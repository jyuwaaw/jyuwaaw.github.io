import { scenesByBook } from './juben-backgrounds.mjs';

// Scripts share only deliberately selected props and locations. Each has its
// own primary art. These quiet close-ups are also useful for larger casts.
const props = {
  seal: ['朱砂印','古风权谋，宫中案头的玉印、朱砂和折子'],
  blade: ['山间故人','古风武侠，山中瀑布、两顶斗笠与一柄垂着红缨的佩剑'],
  lanterns: ['千灯照夜','古风山谷，月洞门里看万盏天灯升起'],
  postroad: ['长亭驿马','古代山道，松下有两匹等候的驿马和一座长亭'],
  inkstone: ['砚边春色','古代书斋，竹影、笔砚与纸上的梨花瓣'],
  letters: ['未拆的信','近代桌面，一束旧信和干花，钢笔和暖黄色的灯光'],
  key: ['晚宴密钥','欧式暗色调，丝绒帘边一把铜钥匙倒映在棋格桌面上'],
  cassette: ['旧磁带','近现代胶片质感，百叶窗下的磁带、耳机与汽水'],
  signal: ['雨夜红灯','现代都市，雨夜里车窗的倒影和远处的红灯'],
  starmap: ['微型星河','未来实验室中的玻璃星轨模型与远处的星光'],
  caseboard: ['桌上疑云','悬疑调查，桌面静物，怀表、细红线、空房的照片'],
  rainpane: ['隔窗细雨','雨夜悬疑，放大镜中一滴雨水折射远方的灯光'],
  flare: ['一线火光','逆光摄影，一根划亮的火柴照亮砖墙'],
  gates: ['朱门灯影','古风宫廷，雨中长廊尽头的朱门与灯笼'],
};

const alternatives = {
  rugu:['seal','inkstone'],qieyuntai:['postroad','gates'],xiejian:['blade','inkstone'],
  dongjun:['inkstone','lanterns'],cangqi:['postroad','inkstone'],luozi:['lanterns','inkstone'],
  shanyue:['lanterns','postroad'],liufang:['inkstone','postroad'],qinfeng:['postroad','seal'],
  jiuzhou:['blade','lanterns'],luofan:['lanterns','inkstone'],tiandicangchun:['letters','rainpane'],
  xuandu:['seal','gates'],jiangxue:['lanterns','blade'],nanqiang:['blade','postroad'],
  niezhang:['gates','blade'],qingchuan:['postroad','blade'],
  guitu:['letters','rainpane'],erliuhuo:['cassette','signal'],london:['key','rainpane'],
  baizhou:['signal','rainpane'],hongdou:['letters','inkstone'],gaobieshi:['cassette','letters'],
  jifeng:['cassette','rainpane'],liumang:['signal','key'],shanzha:['letters','rainpane'],
  hongmei:['letters','inkstone'],yunyun:['lanterns','blade'],luori:['starmap','flare'],
  muse:['letters','rainpane'],qingniao:['letters','flare'],wenchuang:['key','letters'],
  ci:['signal','cassette'],ranshao:['flare','signal'],
  guihe:['flare','rainpane'],yuxing:['starmap','key'],duochong:['caseboard','signal'],
  zero:['key','starmap'],tianqi:['gates','seal'],tanhuan:['gates','seal'],
  zhijian:['letters','cassette'],wutong:['inkstone','gates'],lulu:['signal','lanterns'],
  qingjun:['seal','gates'],liujiao:['caseboard','key'],shizhen:['caseboard','rainpane'],
  huayuan:['starmap','key'],binglin:['letters','flare'],xuexiang:['caseboard','flare'],maodao:['rainpane','caseboard'],
};
// Where a role's invitation turns on a concrete prop, prefer that picture.
// Unlisted roles stay on the main script illustration. An explicit pick wins.
const roleArt = {
  green: {"辰砂":"green-alt"},
  qing: {"苏无度":"inkstone","魏玉卿":"inkstone","阿喜":"lanterns","白怜":"lanterns"},
  sound: {"蔡景深":"sound-group","贺望兰":"sound-alt","顾青琅":"sound-group"},
  moon: {"当归":"moon-alt","迎春":"moon-group","将离":"moon-alt"},
  wild: {"归乡":"wild-alt","空屋":"wild-alt","钉子":"wild-alt"},
  lingyun: {"慕归":"lingyun-ink"},
  rugu: {"卫上黎":"seal","李文瑙":"inkstone"},
  qieyuntai: {"怀宁公主":"postroad","朱懿珩":"postroad"},
  xiejian: {"戚凭川":"blade","任朝野":"blade"},
  dongjun: {"司弱兰":"inkstone","李梦蝶":"inkstone"},
  cangqi: {"君天离":"postroad","柳浅":"inkstone"},
  luozi: {"黄衣女子":"inkstone"},
  shanyue: {"薛焱":"lanterns","瑶姬":"lanterns"},
  liufang: {"陈稷":"inkstone","陈阎芙蓉":"inkstone","方圆":"postroad","赵晚舟":"inkstone"},
  qinfeng: {"蒙昭":"seal","项九歌":"postroad"},
  jiuzhou: {"陆清禾":"blade","林修竹":"blade"},
  luofan: {"无面":"inkstone","白虎":"lanterns"},
  tiandicangchun: {"沈倦":"rainpane","王昕杰":"rainpane"},
  xuandu: {"魏长鱼":"seal","无愿宁":"gates"},
  jiangxue: {"凌七七":"blade","言风":"blade"},
  nanqiang: {"东方寻鹤":"postroad"},
  niezhang: {"应尘":"gates","沈确":"blade"},
  qingchuan: {"轩辕宁":"postroad","应长留":"blade"},
  guitu: {"易澄":"letters","黄佐廷":"letters"},
  erliuhuo: {"白河夜船":"cassette","坏血":"signal"},
  london: {"罗素":"rainpane"},
  baizhou: {"伤寒":"rainpane","蝴蝶":"signal"},
  hongdou: {"霜降":"inkstone","惊蛰":"letters"},
  jifeng: {"沈又":"cassette","江知礼":"cassette"},
  liumang: {"以撒":"signal","程走柳":"signal","缪宏谟":"key"},
  shanzha: {"周缘":"letters","马塞":"letters"},
  hongmei: {"苏鸿雪":"letters"},
  yunyun: {"南窗":"lanterns","赋霄":"blade"},
  luori: {"世纪末的传教者":"starmap"},
  muse: {"红椿":"rainpane","张荞麦":"letters"},
  qingniao: {"宋念":"letters","杜若":"letters"},
  wenchuang: {"维克":"letters","亚当":"key"},
  ci: {"汪远":"signal","吴倩":"cassette"},
  ranshao: {"孟长歌":"flare","蒋文明":"signal"},
  yuxing: {"温子祎":"starmap"},
  tianqi: {"梁辰":"gates","刘白":"seal"},
  tanhuan: {"林江":"gates","萧玄彻":"seal"},
  zhijian: {"周祎":"letters","江知岸":"letters"},
  wutong: {"秋阳":"inkstone","戚兰生":"inkstone","秦洵":"inkstone"},
  lulu: {"方亦舒":"signal","许岱山":"signal"},
  qingjun: {"皇甫赤华":"seal","皇甫景澄":"gates","凌少禹":"gates"},
  liujiao: {"相泽翡翠":"caseboard","岛田琉璃":"key"},
  shizhen: {"岛田琉璃":"caseboard","相泽翡翠":"caseboard"},
  binglin: {"李宛音":"letters","李志仁":"letters"},
  xuexiang: {"卓司元":"caseboard","陈吉":"flare"},
  maodao: {"日向结音":"caseboard","如月唯":"rainpane"},
};
const locationArt = file => {
  const [label, prompt] = props[file] || scenesByBook[file];
  return {label,prompt,file};
};
function preferred(covers, file) {
  const index = file ? covers.findIndex(item=>item.file===file) : -1;
  if (index>0) covers.unshift(...covers.splice(index,1));
  return covers;
}

const ensembleArt = {
  qing:['校门重逢','现代江南雨后校门，曾经的同学撑伞相聚，自行车靠在校门边'],
  green:['并肩谢幕','剧院聚光灯下，众人并肩站在舞台上谢幕'],
  sound:['片场散工','旧上海电影片场，剧组在暖色灯光下聚首'],
  moon:['团圆饭','温暖的厨房，一家人正在围桌吃饭，窗外皓月'],
  wild:['海边碰杯','九十年代海滩，朋友们在落日下举起汽水瓶'],
  lingyun:['城南夜宴','古风客栈宴席，江湖侠客聚首，灯火热闹'],
};

const scenes = {
  green:[['舞台追光','墨绿丝绒舞台，独自站在追光里的人影'],['镜头背后','复古丝网版画，金色灯光、老摄影机和空导演椅']],
  qing:[['烟雨石桥','青绿水墨江南石桥和纸伞'],['放学以后','手绘水粉，雨后的教学楼，自行车旁两把相依的青白雨伞']],
  sound:[['灯下歌台','旧上海绯红帷幕与金色话筒'],['旧日唱片','装饰艺术版画，雨窗与老式黄铜留声机']],
  moon:[['月下人家','蓝色月夜与暖黄色的厨房窗户'],['等你开饭','怀旧水粉，木餐桌、一把空椅和暖灯']],
  wild:[['海边单车','九十年代海岸落日与并排的自行车'],['街角小店','怀旧插画，傍晚的海边小卖部、风扇、汽水']],
  lingyun:[['江湖暮色','暮色江山、酒盏、佩剑与飘动的红穗'],['水墨朱伞','中国水墨画，朱红宫墙下远景背影撑红伞走在雨中','lingyun-ink']],
};
export function visualChoices(id, name, group) {
  const selected = !group && roleArt[id]?.[name];
  if (scenesByBook[id]) {
    return preferred([id,...alternatives[id]].map(locationArt),selected);
  }
  const covers = (scenes[id] || [['原画','原作时代氛围']]).map(([label, prompt, file], i) => ({
    label, prompt, file: file || (i ? id+'-alt' : id),
  }));
  // Keep the lettering left of the lantern on the river cover.
  if (id === 'lingyun') covers[0].titleWidth = 770;
  if (id==='lingyun' && (group ? group.names.includes('方逆') : name==='方逆')) {
    const fang = {label:'雪夜宫门',prompt:'古风电影剧照，雪中朱漆宫门，黑金官袍的冷峻成年男子背手持折好的状纸',file:'lingyun-fang'};
    if (group) covers.push(fang);
    else covers.unshift(fang);
  }
  const [label,prompt] = ensembleArt[id];
  const scene = {label,prompt,file:id+'-group'};
  if (group) covers.unshift(scene);
  else covers.push(scene);
  if (id==='qing') {
    covers.push(locationArt('lanterns'),locationArt('inkstone'));
    if (group) return preferred(covers,'lanterns');
  }
  return preferred(covers, selected);
}
export const voices = ['讲个故事','玩个梗','说句心里话'];

// A new script has no local illustration yet. Offer lettered invitations
// with the actual character's name instead of borrowing another play's cover.
export const papers = [
  {file:'jade',label:'松烟',paper:['#0c1c20','#35675c','#c3dec0'],prompt:'墨绿色调，古典胶片光影，低饱和'},
  {file:'wine',label:'胭脂',paper:['#260f14','#803a3b','#f5cf8d'],prompt:'绛红与琥珀金，复古手绘版画'},
  {file:'lake',label:'月白',paper:['#0c1528','#344c75','#c1dcf5'],prompt:'靛蓝月夜，柔和水粉插画，银白光晕'},
];
