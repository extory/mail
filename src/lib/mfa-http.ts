export async function mfaBody(request:Request):Promise<Record<string,unknown>|null> {
  const reader=request.body?.getReader();if(!reader)return null;
  try{
    let size=0;const chunks:Uint8Array[]=[];
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}chunks.push(value);}
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));return body&&typeof body==='object'&&!Array.isArray(body)?body:null;
  }catch{return null;}finally{reader.releaseLock();}
}
export function mfaError(error:unknown) {
  const allowed=['email_failed','email_cooldown','email_limit','invalid_challenge','already_enabled','not_enabled','invalid_method'];
  const message=error instanceof Error&&allowed.includes(error.message)?error.message:'mfa_failed';
  return Response.json({error:message},{status:message==='email_failed'?503:400,headers:{'Cache-Control':'no-store'}});
}
