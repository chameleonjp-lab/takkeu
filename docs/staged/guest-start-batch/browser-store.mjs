const q = request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
export function createTakkeuBatchStore({indexedDB, keyRange, dbName='takkeu-guest-start-batch-v1'}){
 let connection;
 function db(){
  if(connection)return connection;
  connection=new Promise((resolve,reject)=>{
   const request=indexedDB.open(dbName,1);
   request.onupgradeneeded=()=>{
    const d=request.result;
    if(!d.objectStoreNames.contains('meta'))d.createObjectStore('meta');
    if(!d.objectStoreNames.contains('starts'))d.createObjectStore('starts',{keyPath:'n'}).createIndex('id','id',{unique:true});
   };
   request.onsuccess=()=>{
    const d=request.result;
    d.onversionchange=()=>{d.close();connection=undefined;};
    resolve(d);
   };
   request.onerror=()=>reject(request.error);
  }).catch(e=>{connection=undefined;throw e});
  return connection;
 }
 return {
  async write(action){
   const d=await db();
   const tx=d.transaction(['meta','starts'],'readwrite');
   const done=new Promise((resolve,reject)=>{
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error??Error('batch transaction aborted'));
   });
   const meta=tx.objectStore('meta'), starts=tx.objectStore('starts');
   const p=Promise.resolve().then(()=>action({
    state:()=>q(meta.get('state')),setState:v=>q(meta.put(v,'state')),
    marked:id=>q(starts.index('id').getKey(id)),
    add:r=>q(starts.add(r)),
    range:(lo,hi)=>q(starts.getAll(keyRange.bound(lo,hi))),
   })).catch(e=>{try{tx.abort()}catch{}throw e});
   const [value]=await Promise.all([p,done]);return value;
  },
 };
}
