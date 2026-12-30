-- SPA-783: the benchmark email picks a verified figure from a fixed list
-- (BENCHMARKS in lead-cadence/resources.ts), until the AI can search the web.
-- Its source is linked in Insights. Deploy lead-cadence before running this.
update marketing.followup_cadence_meta
set required_resources = 'benchmarks'
where content = 'Benchmark data relevant to the user' and required_resources is null;
