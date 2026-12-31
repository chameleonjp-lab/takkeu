import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {verifyRedirect,verifyRedirectTar} from '../../scripts/release/distribution.mjs';
import {runInNewContext} from 'node:vm';

test('old host receives only two exact entry files for the reviewed commit', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'takkeu-entry-'));
  const sha='a'.repeat(40);
  const url='https://chameleonjp-lab.github.io/takkeu/';
  const file={bytes:5,sha256:'b'.repeat(64)};
  const manifest={commit:sha,base:'/takkeu/',format:1,client_version:'takkeu-web-clear-3500-1',
    files:{'index.html':file,'release.json':file,'assets/main.js':file}};
  const body=readFileSync('scripts/release/legacy-entry.html','utf8')+'<!-- '+sha+' -->\n';
  const tar=join(dir,'entry.tar');
  const pack=(...more)=>execFileSync('tar',['--format=ustar','-cf',tar,'-C',dir,'./index.html','./play.html',...more]);
  try {
    for(const name of ['index.html','play.html'])writeFileSync(join(dir,name),body);
    pack();
    verifyRedirectTar(tar,sha);
    assert.throws(()=>verifyRedirectTar(tar,'b'.repeat(40)));
    writeFileSync(join(dir,'play.html'),'wrong');
    pack();
    assert.throws(()=>verifyRedirectTar(tar,sha));
    writeFileSync(join(dir,'play.html'),body);
    writeFileSync(join(dir,'extra.js'),'unexpected');
    pack('./extra.js');
    assert.throws(()=>verifyRedirectTar(tar,sha));
    const visited=[];
    const fetcher=async(href,options)=>{
      const u=new URL(href);
      assert.equal(options.redirect,'error');
      assert.equal(u.searchParams.get('release'),sha);
      visited.push(u.pathname);
      return new Response(body);
    };
    await verifyRedirect(manifest,url,sha,{fetcher});
    assert.deepEqual(visited,['/takkeu/index.html','/takkeu/play.html']);
    await assert.rejects(verifyRedirect(manifest,url,'b'.repeat(40),{fetcher}));
    await assert.rejects(verifyRedirect(manifest,'https://chameleonjp.com/takkeu/',sha,{fetcher}));
    await assert.rejects(verifyRedirect(manifest,url,sha,{fetcher:async()=>new Response(body+'x')}));
    const moves=[];
    runInNewContext(body.match(/<script>([\s\S]+?)<\/script>/)[1],{URL,URLSearchParams,
      location:{origin:new URL(url).origin,search:'?lang=ja&next=bad&legacy=1',replace:u=>moves.push(u)},
      document:{querySelector:()=>({})},setTimeout:cb=>cb()});
    assert.deepEqual(moves,['https://chameleonjp.com/takkeu/?lang=ja']);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
