
-- org_id is NOT NULL since migration 006: seed subjects belong to the default org
insert into subjects (org_id, slug, name, health_url, expect_marker, expect_status, latency_ms, log_hint, tier, enabled)
select coalesce((select id from orgs where slug='nelabs'), (select id from orgs order by created_at limit 1)),
       v.slug, v.name, v.health_url, v.expect_marker, v.expect_status, v.latency_ms, v.log_hint, v.tier, v.enabled
from (values
 ('orilee','Orilee workspace','https://orilee.92.60.36.177.sslip.io/login','Orilee',200,4000,'journalctl -u orilee','T2',true),
 ('openconnector','OpenConnector gateway','https://connect.orilee.92.60.36.177.sslip.io/','Open',200,3500,'journalctl -u openconnector','T2',true),
 ('swarm','Swarm itself','http://127.0.0.1:3300/api/health','swarm',200,1500,'journalctl -u swarm','T0',true)
) as v(slug,name,health_url,expect_marker,expect_status,latency_ms,log_hint,tier,enabled)
where not exists (select 1 from subjects s where s.slug = v.slug);

insert into agents (name, persona, purpose, tools, tier, probation) values
 ('Orchestrator','Lead','Decomposes an incident, delegates to specialists, enforces policy and budget','["delegate","budget","policy"]','T2',0),
 ('Sentinel','Watchdog','Probes every subject and opens an incident when a signal crosses its budget','["http_probe","logs","slo"]','T2',0),
 ('Tracer','Forensics','Clusters stack traces and links them to recent commits','["logs","git"]','T1',0),
 ('Cartographer','Mapper','Maps a failure to the file and function that caused it','["repo_index"]','T1',0),
 ('Surgeon','Fixer','Writes the patch on a branch and runs the relevant tests','["git_branch","test_runner"]','T1',0),
 ('Warden','Security','SAST, CVE and isolation checks on any patch before it is verified','["sast","cve","schema_diff"]','T1',0),
 ('Verifier','Prover','Runs the acceptance suites in an ephemeral environment','["test_runner","smoke"]','T1',0),
 ('Herald','Release','Deploys to staging, canaries and rolls back','["ci","deploy_token"]','T1',0),
 ('Archivist','Memory','Keeps the incident ledger and postmortems','["db","vector_index"]','T2',0)
on conflict (name) do nothing;
