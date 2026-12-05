"""Unit tests for MetroSetu API endpoints, recommender, and Gemini/fallback integration."""

import json
from unittest.mock import patch
from django.test import Client, SimpleTestCase, override_settings


class MetroSetuApiTests(SimpleTestCase):
    def setUp(self):
        self.client = Client()

    def test_get_stations(self):
        resp = self.client.get("/api/stations")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["line"], "Line 1")
        self.assertEqual(len(data["stations"]), 3)
        self.assertEqual(data["stations"][0]["name"], "Shivajinagar")

    def test_root_index_returns_200(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_fallback_without_api_key(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "COEP towards Swargate",
                        "language": "en",
                        "station": "st1",
                        "time_band": "morning_peak",
                        "disruptions": {"auto_unavailable": False, "closed_exits": []},
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertIsNone(body["extracted"])
        for key in (
            "platform",
            "exit",
            "crowd_advisory",
            "options",
            "top_pick",
            "buffer",
            "alternate",
            "explanation",
            "source",
        ):
            self.assertIn(key, body)

        self.assertEqual(body["platform"]["id"], "p2")
        self.assertEqual(body["platform"]["towards"], "Swargate")
        self.assertEqual(body["exit"]["id"], "B")
        self.assertTrue(body["exit"]["is_best_exit"])
        self.assertIsNone(body["alternate"])
        breakdown = body["buffer"]["breakdown"]
        self.assertEqual(
            body["buffer"]["transfer_buffer_min"],
            breakdown["exit_walk_min"]
            + breakdown["crowd_delay_min"]
            + breakdown["transport_wait_min"]
            + breakdown["transfer_time_min"],
        )

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_hindi_alias_and_default_platform(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "अस्पताल जाना है",
                        "language": "hi",
                        "station": "Shivajinagar",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertEqual(body["platform"]["id"], "p1")
        self.assertEqual(body["exit"]["id"], "A")
        self.assertEqual(body["crowd_advisory"]["delay_min"], 0)
        self.assertIn("Shivajinagar", body["explanation"])

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_closed_exit_uses_alternate(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "COEP",
                        "language": "mr",
                        "station": "st1",
                        "time_band": "evening_peak",
                        "disruptions": {"auto_unavailable": False, "closed_exits": ["B"]},
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertNotEqual(body["exit"]["id"], "B")
        self.assertFalse(body["exit"]["is_best_exit"])
        self.assertIsNotNone(body["alternate"])
        self.assertEqual(body["alternate"]["exit"]["id"], body["exit"]["id"])
        self.assertTrue(len(body["alternate"]["reason"]) > 0)

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_auto_unavailable_returns_alternate(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "Sinhagad Road Office Park",
                        "language": "en",
                        "station": "st3",
                        "time_band": "morning_peak",
                        "disruptions": {"auto_unavailable": True, "closed_exits": []},
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["exit"]["id"], "B")
        self.assertEqual(body["top_pick"]["mode"], "feeder_bus")
        self.assertTrue(all(opt["mode"] != "auto_rickshaw" for opt in body["options"]))
        self.assertIsNotNone(body["alternate"])
        self.assertNotEqual(body["alternate"]["transport"]["mode"], "auto_rickshaw")

    def test_recommend_with_gemini_success(self):
        mock_extracted = {
            "station": "Civil Court",
            "destination": "District Court",
            "preferences": {"direction": "Swargate", "preferred_mode": None, "lift_needed": True},
        }
        mock_explanation = (
            "Use Platform p2 towards Swargate and exit via Exit A - District Court Side. "
            "Walking takes 6 min for free, with a 15 min total buffer."
        )
        with (
            patch("commute.recommender.extract_query_intent", return_value=mock_extracted),
            patch("commute.recommender.generate_friendly_explanation", return_value=mock_explanation),
        ):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps({"query": "court towards Swargate", "language": "en"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "gemini")
        self.assertEqual(body["station"]["name"], "Civil Court")
        self.assertEqual(body["destination"]["name"], "District Court")
        self.assertEqual(body["platform"]["id"], "p2")
        self.assertEqual(body["explanation"], mock_explanation)
        self.assertEqual(body["extracted"], mock_extracted)

    def test_recommend_gemini_failure_falls_back_cleanly(self):
        with (
            patch("commute.recommender.extract_query_intent", return_value=None),
            patch("commute.recommender.generate_friendly_explanation", return_value=None),
        ):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps({"query": "COEP", "station": "st1", "language": "en"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertEqual(body["destination"]["name"], "College of Engineering")

    def test_unknown_query_returns_404(self):
        with (
            patch("commute.recommender.extract_query_intent", return_value=None),
            patch("commute.recommender.generate_friendly_explanation", return_value=None),
        ):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps({"query": "nonexistent place xyz", "station": "st1"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 404)

    @override_settings(GEMINI_API_KEY="")
    def test_source_and_destination_station_infers_platform(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "source_station": "st1",
                        "destination_station": "st2",
                        "query": "District Court",
                        "language": "en",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source_station"]["id"], "st1")
        self.assertEqual(body["station"]["id"], "st2")
        self.assertEqual(body["stops_count"], 1)
        self.assertEqual(body["platform"]["id"], "p2")

    @override_settings(GEMINI_API_KEY="")
    def test_map_place_pin_falls_back_to_best_exit(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "source_station": "st3",
                        "destination_station": "st1",
                        "query": "FC Road, Pune",
                        "map_place": {"name": "FC Road, Pune", "lat": 18.5284, "lng": 73.8415},
                        "language": "en",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["platform"]["id"], "p1")
        self.assertEqual(body["destination"]["name"], "FC Road, Pune")
        self.assertEqual(body["destination"]["id"], "map_pin")
        self.assertTrue(len(body["options"]) > 0)

    @override_settings(GEMINI_API_KEY="")
    def test_resolve_place_keyword_fallback(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/resolve-place",
                data=json.dumps({"query": "hospital ke paas", "station": "st1", "language": "hi"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertTrue(len(body["suggestions"]) >= 1)
        self.assertEqual(body["suggestions"][0]["matched_destination"], "City Hospital")

    def test_resolve_place_with_gemini_suggestions(self):
        mock_ai = [
            {
                "label": "JM Road near COEP",
                "osm_query": "JM Road Shivajinagar Pune",
                "matched_station": "Shivajinagar",
                "matched_destination": None,
                "reason": "Popular road near Shivajinagar metro",
            }
        ]
        with patch("commute.assistant.resolve_place_suggestions", return_value=mock_ai):
            resp = self.client.post(
                "/api/resolve-place",
                data=json.dumps({"query": "JM Road", "station": "st1", "language": "en"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "gemini")
        self.assertEqual(body["suggestions"][0]["label"], "JM Road near COEP")

    @override_settings(GEMINI_API_KEY="")
    def test_assistant_lift_doubt_fallback(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/assistant",
                data=json.dumps(
                    {
                        "message": "Which exit at Shivajinagar has a lift?",
                        "destination_station": "st1",
                        "language": "en",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertIn("Exit B - College Road", body["reply"])

    def test_assistant_with_gemini_and_route(self):
        with (
            patch(
                "commute.assistant.answer_commute_doubt",
                return_value="Take Platform p2 towards Swargate and exit via Exit B - College Road for COEP.",
            ),
            patch("commute.recommender.extract_query_intent", return_value=None),
            patch("commute.recommender.generate_friendly_explanation", return_value=None),
        ):
            resp = self.client.post(
                "/api/assistant",
                data=json.dumps(
                    {
                        "message": "How do I reach COEP?",
                        "destination_station": "st1",
                        "language": "en",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "gemini")
        self.assertIsNotNone(body["route"])
        self.assertEqual(body["route"]["destination"]["name"], "College of Engineering")
