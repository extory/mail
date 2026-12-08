import { withAuth } from '@/lib/api-auth';
import { bulkSubscriberGroups } from '@/lib/subscriber-review';
export const POST = withAuth(async function POST(request: Request) {
  try {
    const body = await request.json();
    return Response.json(bulkSubscriberGroups(body.ids,body.groupIds,body.action,body.newGroupName));
  } catch (error) {
    return Response.json({error:error instanceof Error ? error.message : 'invalid_request'},{status:400});
  }
});
