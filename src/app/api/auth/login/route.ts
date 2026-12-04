import { signIn } from '@/lib/auth';
import { authInput } from '@/lib/auth-input';
export async function POST(request: Request) {
  const input = await authInput(request);
  if (input instanceof Response) return input;
  const result = await signIn(input.email,input.password);
  return Response.json(result,{status:result.error?401:200,headers:{'Cache-Control':'no-store'}});
}
