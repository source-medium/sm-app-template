# /// script
# requires-python = ">=3.10,<3.15"
# dependencies = ["duckdb==1.4.3", "sqlglot==28.10.1"]
# ///
"""Run the Multi-touch attribution and Attribution health SQL, exactly as src/features/mta emits it, over
small offline fixtures (tests/sql_harness.py). No warehouse is read.

Run: uv run --script tests/test_mta_sql.py (needs node_modules; `pnpm check` runs it when uv is installed).
"""
import unittest

from sql_harness import SqlCase, emit_statements, unbounded_reads

STATEMENTS = emit_statements("tests/unit/mta-sql-statements.test.ts")


class MtaSql(SqlCase):
    statements = STATEMENTS

    def test_every_statement_executes_and_bounds_its_history_reads(self):
        for key, statement in STATEMENTS.items():
            with self.subTest(key):
                self.assertEqual(unbounded_reads(statement), set())
                rows = self.query(key)
                if key == "mta_health":
                    # GROUPING SETS includes the grand total even with no orders.
                    total, = rows
                    self.assertEqual(total["kind"], "total")
                    self.assertFalse(total["orders"])
                    self.assertIsNone(total["revenue"])
                else:
                    self.assertEqual(rows, [])

    def test_preserves_one_order_scope_and_separates_missing_credit(self):
        when = "2026-11-04 07:00:00"
        # Each order's last credited channel, then the source its own evidence names.
        last = {"renewal": "google"}
        source = {"changed": ["google"], "brand": ["google_brand_search"], "conflict": ["google", "meta"],
                  "direct": ["(other)"], "unnamed": ["(none)"]}
        for key in ["same", "changed", "brand", "conflict", "direct", "unnamed", "renewal", "offline", "untagged", "no-journey"]:
            self.insert("obt_orders", [dict(sm_order_key=key, order_processed_at_local_datetime=when,
                is_order_sm_valid=True, sm_channel="retail" if key == "offline" else "online_dtc",
                sm_valid_order_index=2, is_recurring_subscription_order=key == "renewal",
                is_first_subscription_order=key == "same", order_net_revenue=110,
                sm_utm_source_medium="(direct) / (none)" if key == "same" else "meta / paid",
                sm_utm_campaign="(not set)" if key == "same" else "summer")])
            if key == "no-journey":
                continue
            for event in ["purchase", "visit"]:
                self.insert("obt_purchase_journeys_with_mta_models", [dict(purchase_sm_order_key=key,
                    purchase_local_datetime=when, sm_event_name=event, purchase_order_revenue=110,
                    dimension_value={"marketing_channel": "(other)" if key == "untagged" else last.get(key, "meta")},
                    attribution_metadata={"event_utm_source": "(not set)"},
                    unique_dimension_value_count={"marketing_channels": 1},
                    sm_is_purchase_attributable_by={"marketing_channels": key != "untagged"},
                    last_touch_conversion_impact={"marketing_channel": int(event == "visit" and key != "untagged")})])
            for channel in source.get(key, ["meta"]):
                self.insert("fct_order_attribution_signals", [dict(sm_order_key=key, order_processed_at=when,
                    sm_utm_final_source_priority=1, sm_marketing_channel=channel)])
        totals = {r["bucket"]: r["orders"] for r in self.query("mta_compare")}
        # No journey here credits google_brand_search, so that order could not have matched. Only the renewal,
        # which these filters leave out, credits google: whether a channel can be credited never depends on them.
        # (other) and (none) name no channel, so those orders have no clear source, not one the models leave out.
        self.assertEqual(totals, {"same": 1, "different": 1, "outside": 1, "missing": 3, "uncredited": 2})
        for filters, orders, credited in [({}, 8, 6), ({"include_renewals": True}, 9, 7),
                                           ({"direct": "exclude", "unset": "exclude"}, 7, 5)]:
            total = next(r for r in self.query("mta_health", **filters) if r["kind"] == "total")
            self.assertEqual((total["orders"], total["creditable"]), (orders, credited))
            self.assertEqual([r for r in self.query("mta_model", **filters) if r["kind"] == "depth"][0]["purchases"], credited)
            groups = {r["bucket"]: r["orders"] for r in self.query("mta_compare", **filters)}
            self.assertEqual(sum(groups.values()), orders)
            self.assertEqual(groups["uncredited"], orders - credited)
        self.assertEqual(
            [r for r in self.query("mta_model", purchase="repeat", subscription="first") if r["kind"] == "depth"][0]["purchases"], 1
        )
        self.assertEqual(self.query("mta_examples", reason="untagged")[0]["order_key"], "untagged")
        self.assertEqual(self.query("mta_examples", reason="not_tracked")[0]["order_key"], "no-journey")
        self.db.execute("""
            UPDATE sm_experimental.obt_purchase_journeys_with_mta_models
            SET attribution_metadata = struct_pack(event_utm_source := ' Partner ', event_utm_medium := 'Social', event_referrer_domain := NULL)
            WHERE purchase_sm_order_key = 'untagged' AND sm_event_name = 'visit'
        """)
        example = self.query("mta_examples", reason="unmatched_tags")[0]
        self.assertEqual((example["visit"], example["pair"]), ("partner / social", "meta / paid"))

    def test_bounds_examples_after_counting_all_filtered_orders(self):
        self.insert("obt_orders", [dict(sm_order_key=str(i), order_processed_at_local_datetime="2026-11-04 07:00:00",
            is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=10, sm_valid_order_index=2,
            sm_order_type="Subscription & One-time", is_recurring_subscription_order=True,
            sm_utm_source_medium=" (Direct) / (NONE) ", sm_utm_campaign=" (Not Set) ",
            sm_zero_party_attribution_source="Podcast", sm_order_referrer_domain="example.org",
            sm_order_landing_page="/Shop") for i in range(30)])
        filters = dict(include_renewals=True, purchase="repeat", subscription="recurring", cart="mixed",
                       response="present", survey="pod", referrer="EXAMPLE", landing="shop", direct="only", unset="only")
        rows = self.query("mta_compare", **filters)
        self.assertEqual(len(rows), 25)
        self.assertEqual({(r["orders"], r["amount"]) for r in rows}, {(30, 300)})
        self.assertEqual(len(self.query("mta_examples", reason="not_tracked", **filters)), 25)
        for key, value in [("response", "missing"), ("subscription", "once"), ("none", "only"),
                           ("survey", "unknown"), ("referrer", "google"), ("landing", "home")]:
            self.assertEqual(self.query("mta_compare", **{**filters, key: value}), [], key)

    def test_compare_does_not_choose_an_arbitrary_last_touch_or_count_other_stores(self):
        when = "2026-11-04 07:00:00"
        self.insert("obt_orders", [dict(sm_order_key="a1", order_processed_at_local_datetime=when,
            is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=110)])
        def touch(channel, store="a"):
            return dict(purchase_sm_order_key="a1", sm_store_id=store, purchase_local_datetime=when,
                        sm_event_name="visit" if channel else "purchase",
                        dimension_value={"marketing_channel": channel},
                        sm_is_purchase_attributable_by={"marketing_channels": True},
                        last_touch_conversion_impact={"marketing_channel": int(bool(channel))})
        self.insert("obt_purchase_journeys_with_mta_models", [touch(None), touch("meta"), touch("search", "b")])
        self.insert("fct_order_attribution_signals", [dict(sm_store_id=s, sm_order_key="a1", order_processed_at=when,
            sm_utm_final_source_priority=1, sm_marketing_channel=c) for s, c in [("a", "meta"), ("b", "search")]])
        self.assertEqual(self.query("mta_compare")[0]["bucket"], "same")
        self.insert("obt_purchase_journeys_with_mta_models", [touch("search")])
        row, = self.query("mta_compare")
        self.assertEqual((row["bucket"], row["last_channel"], row["orders"]), ("uncredited", None, 1))

    def test_ads_total_every_level_and_keep_what_names_no_ad_past_the_cap(self):
        def spend(level, ad_id=None, **values):
            return dict(date="2026-11-04", sm_channel="online_dtc", source_system="meta_ads", waterfall_level=level,
                        ad_id=ad_id, ad_campaign_name="Summer", ad_spend=10, sm_last_touch_revenue=5, **values)
        self.insert("rpt_ad_attribution_performance_daily", [
            *[spend("ad_level", str(i)) for i in range(201)],
            # Neither a lower level nor an ad row without an ID can be credited to one ad.
            {**spend("campaign_level"), "ad_spend": 1, "sm_last_touch_revenue": 700},
            {**spend("ad_level"), "ad_spend": None, "sm_last_touch_revenue": 30},
            {**spend("ad_group_level"), "sm_channel": "amazon"}, {**spend("ad_level", "b"), "sm_store_id": "b"}])
        rows = self.query("mta_ads")
        # Meta's older code is the same platform, so an ad stored under both is one row.
        self.insert("rpt_ad_attribution_performance_daily", [{**spend("ad_level", "0"), "source_system": "facebook_ads"}])
        both = [r for r in self.query("mta_ads") if r["ad_id"] == "0"]
        self.assertEqual([(r["platform"], r["spend"], r["ad_count"]) for r in both], [("meta_ads", 20, 201)])
        ads = [r for r in rows if r["ad_id"] is not None]
        rest, = [r for r in rows if r["ad_id"] is None]
        self.assertEqual((len(ads), rest["platform"], rest["spend"], rest["last_revenue"]), (200, None, 1, 730))
        self.assertEqual({(r["ad_count"], r["total_spend"], r["total_last_revenue"]) for r in rows}, {(201, 2011, 1735)})

    def test_shared_ad_keeps_one_row_without_assigning_all_spend_to_one_campaign(self):
        base = dict(date="2026-11-04", sm_channel="online_dtc", source_system="applovin", waterfall_level="ad_level",
                    ad_id="shared", sm_last_touch_revenue=5)
        self.insert("rpt_ad_attribution_performance_daily", [
            dict(base, ad_campaign_id="a", ad_campaign_name="Summer", ad_spend=10),
            dict(base, ad_campaign_id="b", ad_campaign_name="Winter", ad_spend=90)])
        ad, = self.query("mta_ads")
        self.assertEqual((ad["campaign_name"], ad["spend"], ad["last_revenue"]), ("Multiple campaigns", 100, 10))

    def test_campaign_names_are_a_fallback_only_for_incomplete_ids(self):
        def row(ad, day, campaign, name):
            return dict(date=day, sm_channel="online_dtc", source_system="applovin", waterfall_level="ad_level",
                        ad_id=ad, ad_campaign_id=campaign, ad_campaign_name=name, ad_spend=1)
        self.insert("rpt_ad_attribution_performance_daily", [
            row("mixed", "2026-11-04", "a", "One"), row("mixed", "2026-11-04", None, "Two"),
            row("unknown", "2026-11-04", None, "One"), row("unknown", "2026-11-04", None, "Two"),
            row("shared", "2026-11-04", "a", "One"), row("shared", "2026-11-04", "b", "One"),
            row("rename", "2026-11-03", "a", "Old"), row("rename", "2026-11-04", "a", "New")])
        self.assertEqual({r["ad_id"]: r["campaign_name"] for r in self.query("mta_ads")},
                         {"mixed": "Multiple campaigns", "unknown": "Multiple campaigns",
                          "shared": "Multiple campaigns", "rename": "New"})

    def test_an_ad_keeps_its_newest_recorded_name_campaign_and_image(self):
        base = dict(sm_channel="online_dtc", source_system="meta_ads", waterfall_level="ad_level", ad_id="1",
                    ad_campaign_id="c", ad_spend=1)
        named = lambda day, name: dict(base, date=day, ad_name=name + " ad", ad_campaign_name=name + " campaign",
                                       ad_creative_image_url="https://cdn.example/" + name)
        # The newest day records none of the three, and a blank image counts as none.
        self.insert("rpt_ad_attribution_performance_daily", [
            named("2026-11-03", "Old"), named("2026-11-04", "New"), dict(base, date="2026-11-05", ad_creative_image_url=" ")])
        ad, = self.query("mta_ads")
        self.assertEqual((ad["ad_name"], ad["campaign_name"], ad["image_url"], ad["spend"]),
                         ("New ad", "New campaign", "https://cdn.example/New", 3))

    def test_ads_list_brand_search_campaigns_like_any_other(self):
        # The report has already decided what brand campaigns are credited, so the dashboard filters none out.
        self.insert("rpt_ad_attribution_performance_daily", [
            dict(date="2026-11-04", sm_channel="online_dtc", source_system="google_ads", waterfall_level="ad_level",
                 ad_id=ad_id, ad_spend=10, ad_campaign_tactic="Brand", ad_campaign_type=campaign_type)
            for ad_id, campaign_type in [("search", "Search"), ("video", "Video")]])
        self.assertEqual(sorted(r["ad_id"] for r in self.query("mta_ads")), ["search", "video"])

    def test_models_can_differ_on_one_ad_when_only_last_touch_credits_the_other(self):
        when = "2026-11-04 07:00:00"
        def journey(key, touches, distinct, days, by_ad=True, by_channel=True):
            self.insert("obt_orders", [dict(sm_order_key=key, order_processed_at_local_datetime=when,
                is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=100)])
            row = dict(purchase_sm_order_key=key, purchase_local_datetime=when, purchase_order_revenue=100)
            self.insert("obt_purchase_journeys_with_mta_models", [
                {**row, "sm_event_name": "purchase", "sm_is_purchase_attributable_by": {"ads": by_ad, "marketing_channels": by_channel},
                 "unique_dimension_value_count": {"ads": distinct}, "days_to_conversion": {"marketing_channel": days}},
                # A visit that matched no ad still carries its raw tag as the name.
                *[{**row, "sm_event_name": "visit", "dimension_value": {"ad": ad or "raw-tag"},
                   **{f"{model}_{measure}_impact": {"marketing_channel": value, "ad": value if ad else 0}
                      for model, credit in (("first_touch", first), ("linear", linear), ("last_touch", last))
                      for measure, value in (("conversion", credit), ("revenue", 100 * credit))}}
                  for ad, first, linear, last in touches]])
        # One ad and nothing else; two ads; one ad, then an email visit's ad that only last touch credits, so the
        # ad count stays 1; and a journey with only that email visit, which no channel can be credited for.
        journey("one", [("Tote", 1, 1, 1)], 1, 2)
        journey("two", [("Tote", 1, 0.5, 0), ("Bag", 0, 0.5, 1)], 2, 4)
        journey("emailed", [("Tote", 1, 1, 0), ("Emailed", 0, 0, 1)], 1, 6)
        journey("only-email", [("Emailed", 0, 0, 1)], 0, None, by_ad=False, by_channel=False)
        # An ad, then an organic visit that takes last touch: one ad, and credit the ad did not earn. Then only an
        # organic visit: no ad at all, and still a purchase the ads view covers, as the channel view does.
        journey("organic", [("Tote", 1, 0.5, 0), (None, 0, 0.5, 1)], 1, 8)
        journey("only-organic", [(None, 1, 1, 1)], 0, 10, by_ad=False)
        by_ad = self.query("mta_model_by_ad")
        self.assertEqual([r for r in by_ad if r["kind"] == "not_credited"], [])
        self.assertEqual([(r["distinct_values"], r["purchases"], r["can_differ"], r["revenue"]) for r in by_ad if r["kind"] == "depth"],
                         [(0, 1, 0, 100), (1, 3, 2, 300), (2, 1, 1, 100)])
        self.assertEqual([(r["distinct_values"], r["can_differ"]) for r in self.query("mta_model_by_ad", min_values=2) if r["kind"] == "depth"], [(2, 1)])
        # Each model divides the same five purchases, the organic visits' share on its own row. The
        # one with only an email visit is in none of them.
        self.assertEqual([(r["label"], r["first_revenue"], r["linear_revenue"], r["last_revenue"], r["last_conversions"])
                          for r in by_ad if r["kind"] == "credit"],
                         [("Tote", 400, 300, 100, 1), ("No matched ad", 100, 150, 200, 2), ("Bag", 0, 50, 100, 1),
                          ("Emailed", 0, 0, 100, 1)])
        self.assertEqual([(r["label"], r["purchases"], r["total_days"], r["revenue"]) for r in by_ad if r["kind"] == "days"],
                         [("Tote", 4, 20, 400), ("No matched ad", 1, 10, 100)])

    def test_health_keeps_order_revenue_comparable_when_tracking_stops(self):
        for day, tracked in [("2026-11-04", True), ("2026-11-20", False)]:
            when = f"{day} 07:00:00"
            self.insert("obt_orders", [dict(sm_order_key=day, order_processed_at_local_datetime=when,
                is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=100)])
            if tracked:
                self.insert("obt_purchase_journeys_with_mta_models", [dict(purchase_sm_order_key=day,
                    purchase_local_datetime=when, sm_event_name="purchase")])
        total = next(r for r in self.query("mta_health") if r["kind"] == "total")
        self.assertEqual((str(total["latest_date"]), str(total["tracked_latest_date"])), ("2026-11-20", "2026-11-04"))
        self.assertEqual((total["revenue"], total["previous_tracked_latest_date"]), (200, None))

    def test_health_tags_show_the_most_used_spelling_and_count_each_order_once(self):
        when = "2026-11-04 07:00:00"
        for key, source, channel in [("a", "Partner", "(other)"), ("b", "Partner", "(other)"), ("c", " partner ", "(other)"),
                                     ("e", "aftership", "order_tracking")]:
            self.insert("obt_orders", [dict(sm_order_key=key, order_processed_at_local_datetime=when,
                is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=10)])
            touch = dict(purchase_sm_order_key=key, purchase_local_datetime=when, sm_event_name="visit",
                dimension_value={"marketing_channel": channel},
                attribution_metadata={"event_utm_source": source, "event_utm_medium": "social", "event_referrer_domain": "example.org"})
            self.insert("obt_purchase_journeys_with_mta_models", [touch, touch, dict(purchase_sm_order_key=key,
                purchase_local_datetime=when, sm_event_name="purchase")])
        rows = [(r["reason"], r["channel"], r["utm_source"], r["referrer"], r["orders"], r["revenue"], r["tags"])
                for r in self.query("mta_health_tags")]
        self.assertEqual(rows, [("excluded_channel", "order_tracking", "aftership", None, 1, 10, 1),
                                ("unmatched_tags", "(other)", "Partner", None, 3, 30, 1)])

    def test_names_purchases_the_channel_models_leave_out_and_no_others(self):
        when = "2026-11-04 07:00:00"
        def journey(key, *visits, credited=False, **order):
            self.insert("obt_orders", [{**dict(sm_order_key=key, order_processed_at_local_datetime=when,
                is_order_sm_valid=True, sm_channel="online_dtc", order_net_revenue=999), **order}])
            shared = dict(purchase_sm_order_key=key, purchase_local_datetime=when, purchase_order_revenue=10,
                          sm_is_purchase_attributable_by={"marketing_channels": credited})
            self.insert("obt_purchase_journeys_with_mta_models", [dict(shared, sm_event_name="purchase"), *[
                dict(shared, sm_event_name="visit", dimension_value={"marketing_channel": channel},
                     is_valid_touch={"marketing_channel_all": valid}) for channel, valid in visits]])
        journey("email", ("email", True))
        journey("email-and-tracking", ("order_tracking", False), ("email", True))
        # With nothing else to credit, the warehouse makes a brand search visit valid, so the order is not listed.
        journey("brand", ("brand_search", True), ("(none)", False), credited=True)
        journey("tracking", ("order_tracking", False))
        journey("direct", ("(none)", False))
        # Orders the report's own filters leave out are not in this note either.
        journey("renewal", ("email", True), sm_valid_order_index=2, is_recurring_subscription_order=True)
        journey("retail", ("email", True), sm_channel="retail")
        rows = {r["label"]: (r["purchases"], r["revenue"]) for r in self.query("mta_model") if r["kind"] == "not_credited"}
        # An order with both reasons counts once, under email and SMS, as Attribution health counts it.
        self.assertEqual(rows, {"email_sms_only": (2, 20)})

    def test_spend_counts_an_ad_as_credited_when_its_credit_lands_on_a_day_without_spend(self):
        def row(level, spend, conversions=0, **ids):
            return dict(date="2026-11-04", sm_channel="online_dtc", source_system="meta_ads", waterfall_level=level,
                        ad_spend=spend, sm_last_touch_conversions=conversions, **ids)
        self.insert("rpt_ad_attribution_performance_daily", [
            row("ad_level", 10, ad_id="1", ad_group_id="g", ad_campaign_id="c"),
            # The credit for that ad, on a day it spent nothing: the row carries no parent IDs, and an older platform code.
            {**row("ad_level", None, 1, ad_id="1"), "date": "2026-11-05", "source_system": "facebook_ads"},
            row("ad_level", 20, ad_id="2", ad_group_id="g", ad_campaign_id="c"),
            row("campaign_level", 5, 1, ad_campaign_id="c"), row("channel_level", 3),
            {**row("ad_level", 900, 1, ad_id="3"), "sm_channel": "amazon"}])
        self.assertEqual([(r["waterfall_level"], r["spend"], r["credited_spend"]) for r in self.query("mta_health_spend")],
                         [("ad_level", 30, 10), ("campaign_level", 5, 5), ("channel_level", 3, None)])


if __name__ == "__main__":
    unittest.main()
