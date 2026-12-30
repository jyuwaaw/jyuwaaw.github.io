import { variants } from './juben-lines.mjs';
import { groups } from './juben-groups.mjs';
import { references } from './juben-references.mjs';

// Shared by the Astro data route and the single-file preview. A page only needs
// the selected book. Keep the links out of the invitation and exported PNG.
export function creativeNotes({id,roles,seatsOnly}) {
  const background = {
    green:'追光落在哪儿，谁就能被看见。以舞台、镜头和观众的目光写这场邀请。',
    qing:'从江南的雨、伞和桥头相会写起。另有借用现代校园的故事。',
    sound:'旧上海的影坛里，台上的表演与幕后的选择一样重要。',
    moon:'闽南家里的餐桌、月光和一盏晚归时留的灯。借家常小事写牵挂。',
    wild:'九十年代的东港。小卖部、堤岸、单车和少年时的伙伴。',
    lingyun:'朝堂有规矩，江湖有人情。把两者放进同一件小事里。',
  }[id] || roles.find(r=>r.name==='待分角')?.motif;
  return {
    background,
    angles:seatsOnly ? {} : Object.fromEntries(roles.filter(r=>r.name!=='待分角')
      .map(({name,motif})=>[name,motif.replace('，不写爱情','，想靠自己站到正中间')])),
  };
}

export function scriptData(play) {
  const {id,roles}=play;
  return {
    ...Object.fromEntries(roles.map(({name, draft}) => [name, variants(id,name,draft)])),
    ensemble:groups[id],
    notes:creativeNotes(play),
    references:references[id] || [],
  };
}
