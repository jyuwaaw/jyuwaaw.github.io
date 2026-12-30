import period from './juben-period.mjs';
import modern from './juben-modern.mjs';
import mystery from './juben-mystery.mjs';
import { scenesByBook } from './juben-backgrounds.mjs';

const roleSpellings = {
  dongjun:{司若兰:'司弱兰'}, qinfeng:{李慕臻:'李慕蓁'}, jiuzhou:{陆青禾:'陆清禾'},
  qingchuan:{柳青鹊:'柳清鹊'}, wutong:{昭昭:'程昭昭'}, xuexiang:{李司元:'卓司元'},
};

const two = text => text.replace('/', '\n');
const speech = text => '「' + text.replace('/','') + '」';
const words = text => text.replaceAll('|','\n\n');

// The short versions can stand alone in a chat. Keep the recruitment line out
// of all drafts, so editing the time/place never means rewriting the story.
function short(text, end, joke) {
  const [a,b,c,d] = text.split('/');
  const title = a+'\n'+b;
  const quote = joke ? '「'+c+'」\n「'+d+'」' : c+'\n'+d;
  return {title,quote,end,body:a+b+'\n\n'+quote};
}

export const popularGroups = {};
export const popularPlays = [...period,...modern,...mystery].map(book=>{
  const {id,name,aliases,era,summary,seatsOnly} = book;
  const [,scene,color] = scenesByBook[id];
  const end = two(book.end);
  const title = two(book.title);
  const body = words(book.story);
  const core = {title,end,quote:two(book.chorus),body:body.replace('#','{clues}')};
  const side = [short(book.joke,end,true),short(book.quiet,end,false)];
  const clues = Object.fromEntries(book.roles.map(([name,,line])=>[name,speech(line)]));
  popularGroups[id] = {clues, fallback:speech(book.chorus), drafts:[core,...side]};
  const roles = [...book.roles,['待分角',summary,book.chorus]].map(([name,motif,line,headline,tale,sendoff])=>({
    name,motif,draft:{
      title:headline ? two(headline) : title, quote:two(line),
      body:words(tale || book.story).replace('#',speech(line)), end:sendoff ? two(sendoff) : end,
    },
  }));
  return {id,name,aliases,era,color,scene,roles,roleAliases:roleSpellings[id],seatsOnly,settings:[summary,scene]};
});
