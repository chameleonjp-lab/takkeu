import test from 'node:test';
import assert from 'node:assert/strict';
import {createTakkeuBatchTransport} from './browser-transport.mjs';
const receiver='http://127.0.0.1:1234/local', clientVersion='fixture';
const fixture={producer:'p',from:1,ids:['one'],days:['2026-12-07'],token:'local lease never serialized'};
const make=request=>createTakkeuBatchTransport({receiver,clientVersion,request,timeoutMs:20});
test('maps only the RPC fields and keeps best-effort exit support',async()=>{
 const send=make(async(href,opt)=>{
  assert.equal(href,receiver);
  assert.equal(opt.keepalive,true);assert.equal(opt.redirect,'error');
  assert.deepEqual(JSON.parse(opt.body),{p_producer:'p',p_from:1,p_ids:['one'],p_days:['2026-12-07'],p_version:'fixture'});
  return {ok:true,json:async()=>({status:'ok',accepted:2})};
 });
 assert.deepEqual(await send(fixture),{status:'ok',accepted:2});
});
test('returns retryable for auth or proxy response, not data rejection',async()=>{
 assert.deepEqual(await make(async()=>({ok:false,status:403}))(fixture),{status:'retry_network'});
 assert.deepEqual(await make(async()=>({ok:true,json:async()=>[{status:'invalid'}]}))(fixture),{status:'retry_network'});
});
test('hung response body times out before lease, even if transport ignores abort',async()=>{
 let signal;
 const send=make(async(_,opt)=>{signal=opt.signal;return {ok:true,json:()=>new Promise(()=>{})};});
 assert.deepEqual(await send(fixture),{status:'retry_network'});
 assert.equal(signal.aborted,true);
});
