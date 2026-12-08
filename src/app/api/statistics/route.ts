import { withAuth } from '@/lib/api-auth';
import { readPage } from '@/lib/server-pagination';
import { queryCampaignStatistics,setStatisticsTestGroups,setCampaignGroup } from '@/lib/campaign-statistics';
import type { CampaignFilter } from '@/lib/campaign-filter';
export const GET = withAuth(async function GET(request:Request) {
  const params=new URL(request.url).searchParams;
  const group=params.get('groupId'), field=params.get('field') || 'all';
  if((group!==null&&(!Number.isSafeInteger(Number(group))||Number(group)<-1))||!['all','subject','group'].includes(field))return Response.json({error:'Invalid filter'},{status:400});
  return Response.json(queryCampaignStatistics({search:(params.get('search')||'').slice(0,200),field:field as CampaignFilter['field'],groupId:group===null?undefined:Number(group),excludeTests:params.get('excludeTests')==='true'},readPage(params)));
});
export const PUT = withAuth(async function PUT(request:Request) {
  try{const body=await request.json();setStatisticsTestGroups(body.groupIds);return Response.json({success:true});}
  catch{return Response.json({error:'테스트 그룹 설정을 저장하지 못했습니다.'},{status:400});}
});
export const PATCH = withAuth(async function PATCH(request:Request) {
  try{const body=await request.json();setCampaignGroup(body.id,body.groupId);return Response.json({success:true});}
  catch{return Response.json({error:'캠페인 그룹을 저장하지 못했습니다.'},{status:400});}
});
