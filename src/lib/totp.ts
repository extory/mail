import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  let bits=0,value=0,result='';
  for(const byte of randomBytes(20)){value=(value<<8)|byte;bits+=8;while(bits>=5){bits-=5;result+=alphabet[(value>>>bits)&31];}}
  return result;
}
function decode(secret:string) {
  let bits=0,value=0;const bytes:number[]=[];
  for(const char of secret){const n=alphabet.indexOf(char);if(n<0)throw new Error('Invalid secret');value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;bytes.push((value>>>bits)&255);}}
  return Buffer.from(bytes);
}
// RFC 6238 / RFC 4226: Authy-compatible SHA-1, 30-second steps, six digits.
export function totpCode(secret:string,counter:number,digits=6) {
  const message=Buffer.alloc(8);message.writeBigUInt64BE(BigInt(counter));
  const digest=createHmac('sha1',decode(secret)).update(message).digest(),offset=digest[19]&15;
  return String((digest.readUInt32BE(offset)&0x7fffffff)%10**digits).padStart(digits,'0');
}
export function matchTotp(secret:string,code:string,lastCounter=-1,now=Date.now()) {
  if(!/^\d{6}$/.test(code))return null;
  const current=Math.floor(now/30000);
  for(const counter of [current,current-1,current+1]){
    if(counter>lastCounter&&counter>=0&&timingSafeEqual(Buffer.from(code),Buffer.from(totpCode(secret,counter))))return counter;
  }
  return null;
}
