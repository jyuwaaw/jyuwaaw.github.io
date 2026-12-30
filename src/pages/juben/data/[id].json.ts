import type { APIRoute } from 'astro';
import { plays } from '../../../../lib/juben.mjs';
import { scriptData } from '../../../../lib/juben-payload.mjs';

export const getStaticPaths = () => plays.map(play => ({
  params: { id:play.id }, props: { scripts:scriptData(play) },
}));

export const GET: APIRoute = ({ props }) => Response.json(props.scripts);
