import { signUp } from '@/lib/auth';
import { authInput } from '@/lib/auth-input';
export async function POST(request: Request) {
  const input = await authInput(request);
  if (input instanceof Response) return input;
  if (input.password.length<8) return Response.json({error:'Password must be at least 8 characters'},{status:400});
  const result = await signUp(input.email,input.password,input.inviteCode);
  return Response.json(result,{status:result.error?400:200,headers:{'Cache-Control':'no-store'}});
}
