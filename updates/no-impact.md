# Reviewed changes with no customer impact

No customer impact: SECURITY.md and CONTRIBUTING.md point to the update guide; `pnpm template:update` alone only prints a plan (2026-12-25).
No customer impact: docs/managed.md gives the publish link after the hosted checks, as the agent prompt already does (2026-12-27).
No customer impact: the Odoo checksum updates the vendored icon registry only. The template ships no Odoo mark and changes no dashboard (2026-12-28).
No customer impact: SQL unit tests cap Python below 3.15 so uv uses prebuilt DuckDB wheels in development and CI; no template app code or dashboard changed (2026-12-29).
No customer impact: docs/cloud.md and the sm-cloud skill mention connecting without a key, which docs/connect.md already explains (2026-12-30).
No customer impact: the ShipHero checksum updates the vendored icon registry only. The template ships no ShipHero mark and changes no dashboard (2026-12-31).
No customer impact: removed the Cursor and Copilot pointer files (both tools read AGENTS.md), three unused types, the sample photo prompts, a dated dependency audit and the README's animated tour; no dashboard or command changed (2027-01-01).
No customer impact: removed SourceMedium's internal cloud-agent helper, its tool list and its guide; `node scripts/setup-agent.mjs` still sets up your own agents and no dashboard changed (2027-01-01).
No customer impact: README screenshots retaken with the current menu; the screenshot script shares one crop helper (2027-01-01).
No customer impact: the AfterShip checksum updates the vendored icon registry only. The template ships no AfterShip mark and changes no dashboard (2027-01-01).
