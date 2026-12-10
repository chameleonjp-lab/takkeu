import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { prepareMigrationSql } from '../../scripts/release/prepare-production.mjs';
import { prepareInspectorSql } from '../../scripts/release/prepare-rest-inspector.mjs';
import { marker } from '../helpers/mergeReleaseFixture.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
test('A/B production proposals remain byte-identical to the explicitly reviewed SQL',()=>{
  assert.equal(hash(readFileSync('supabase/migrations/20261027032043_takkeu_hall_of_fame.sql','utf8')),'b6a9828852e3b87840348814559353dec8b0286d6d6642dee7952b4fe9ef009b');
  assert.equal(hash(prepareMigrationSql()),'72536610960ad68664bd6da96de48de81832c4287eb3df4a296abc3627fffdc9');
  const b=readFileSync('supabase/migrations/20261028124434_takkeu_release_rest_inspector.sql','utf8');
  assert.equal(hash(b),'6cd7f3b046aee78e960d64363f14ac8b9c1b1e3490bd9c4f96180d6b1d8a7d34');
  assert.equal(prepareInspectorSql(),b);
});
test('release marker names the actual new PR and fixtures exercise that exact release',()=>{
  const target=JSON.parse(readFileSync('scripts/release/release-target.json','utf8'));
  assert.deepEqual(target,{format:1,release:'takkeu-i18n-15-20261030',pull_request:35,head_ref:'feat/i18n-15-languages',client_version:'takkeu-web-clear-3500-1'});
  assert.deepEqual(marker,target);
});
test('dedicated PR readiness requires live public GET/HEAD proof and preserves offline CI',()=>{
  const source=readFileSync('.github/workflows/production-readiness.yml','utf8'),workflow=parse(source);
  const gate=workflow.jobs['production-contract'];
  assert.deepEqual(Object.keys(workflow.on),['pull_request']);
  assert.deepEqual(workflow.permissions,{contents:'read'});
  assert.equal(gate.if,undefined);
  const probe=gate.steps.find(s=>s.run?.includes('check-database-rest.mjs'));
  assert.ok(probe);assert.match(probe.run,/set -o pipefail/);
  assert.doesNotMatch(probe.run,/continue-on-error|\|\| true/);
  assert.ok(!Object.values(workflow.jobs).some(j=>j['continue-on-error']));
  assert.ok(!gate.steps.some(s=>s['continue-on-error']));
  assert.equal(gate.steps.find(s=>s.uses?.startsWith('actions/upload-artifact@')).if,'always()');
  assert.doesNotMatch(source,/secrets\.|TAKKEU_RELEASE_PG|PGPASSWORD|pages: write|id-token: write/);
  const ci=readFileSync('.github/workflows/ci.yml','utf8');
  assert.doesNotMatch(ci,/pages: write|id-token: write|check-database/);
});


test('PR 41 outage is a failed check before the live probe, never an accepted release proof',()=>{
  const workflow=parse(readFileSync('.github/workflows/production-readiness.yml','utf8'));
  const gate=workflow.jobs['production-contract'], hold=gate.steps[0];
  assert.equal(hold.if,"github.repository == 'chameleonjp-lab/takkeu' && github.event.pull_request.number == 41");
  assert.match(hold.name,/Block staging PR 41/);
  assert.equal(gate.steps.find(step=>step.run?.includes('check-database-rest.mjs')).if,undefined);
  const summary=join(mkdtempSync(join(tmpdir(),'takkeu-readiness-hold-')),'summary.md');
  const result=spawnSync('bash',['-c',hold.run],{encoding:'utf8',env:{GITHUB_STEP_SUMMARY:summary}});
  assert.equal(result.status,1);
  assert.match(result.stdout,/Production contract deferred/);
  assert.match(readFileSync(summary,'utf8'),/No production request was made/);
  assert.doesNotMatch(hold.run,/curl|wget|fetch|node /);
});

test('offline workflow keeps existing verification and splits only WebKit interaction',()=>{
  const workflow=parse(readFileSync('.github/workflows/ci.yml','utf8'));
  const browser=workflow.jobs.browser, matrix=browser.strategy.matrix;
  assert.equal(browser['timeout-minutes'],20);
  assert.deepEqual(matrix.project,['chromium','webkit']);
  assert.deepEqual(matrix.suite,['interaction','load']);
  assert.deepEqual(matrix.exclude,[{project:'webkit',suite:'interaction'}]);
  assert.deepEqual(matrix.include.map(row=>[row.project,row.suite,row.shard,row.shard_id]),[
    ['webkit','interaction','1/2','-part-1'],['webkit','interaction','2/2','-part-2'],
  ]);
  assert.deepEqual(workflow.jobs.verify.needs,['core','browser']);
  const staged=workflow.jobs['staged-batch'];
  assert.match(staged.if,/github.event_name == 'pull_request'.*number == 41$/);
  const run=staged.steps.at(-1).run;
  assert.match(run,/set -euo pipefail/);
  assert.match(run,/verify-browser-journal-reopen/);
  assert.match(run,/verify-browser-lifecycle/);
  assert.match(run,/verify-browser-transport/);
  assert.doesNotMatch(run,/https?:|supabase|check-database-rest|deploy-pages/i);
});
