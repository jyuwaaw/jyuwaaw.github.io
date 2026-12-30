import { readBody } from '../workers/homescreen/transcribe.mjs';
import { localBudget } from '../workers/homescreen/juben-limits.mjs';
import { juben } from '../workers/homescreen/juben.mjs';

// Only injected during local development. Keep budgets separate from production.
const reserve = localBudget();
export async function POST({request}) {
  const url = new URL(request.url);
  if (!['127.0.0.1','localhost'].includes(url.hostname) || request.headers.get('origin') !== url.origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) return new Response(null,{status:403});
  if (Number(request.headers.get('content-length'))>4096) return new Response(null,{status:413});
  try {
    const key = process.env.OPENAI_API_KEY || import.meta.env?.OPENAI_API_KEY;
    const [status,data] = await juben(await readBody(request, 4096), {OPENAI_API_KEY:key}, reserve);
    return Response.json(data, {status,headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({error:'生成服务暂时无法连接，仍可编辑原稿。'},{status:502});
  }
}
