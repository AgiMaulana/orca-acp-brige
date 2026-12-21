import { writeFileSync } from 'node:fs';

const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const rect = (x,y,w,h,fill,stroke='none',r=12) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
const text = (x,y,s,size=16,color='#e2eaf6',weight=400) => `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}">${escape(s)}</text>`;
const line = (x,y,x2,y2,color='#26364b') => `<path d="M${x} ${y} L${x2} ${y2}" stroke="${color}" fill="none"/>`;
const wrap = body => `<svg xmlns="http://www.w3.org/2000/svg" width="1408" height="836" viewBox="0 0 1280 760"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#0c1e32"/><stop offset="1" stop-color="#102b36"/></linearGradient></defs><g font-family="Arial, Helvetica, sans-serif">${rect(0,0,1280,760,'url(#bg)','none',0)}${body}</g></svg>`;
function shell(title,subtitle) {
  return rect(48,42,1184,674,'#111b2a','#38516b',18)
    + rect(48,42,1184,52,'#192638','none',18)
    + [0,1,2].map(i=>`<circle cx="${73+i*19}" cy="68" r="5" fill="${['#ff7777','#f7c66b','#42dab6'][i]}"/>`).join('')
    + text(154,74,'ACP Bridge  /  Illustrated preview',16,'#b7c7d9')
    + text(82,143,title,30,'#f2f6fc',700) + text(82,172,subtitle,16,'#9badc2')
    + line(82,195,1198,195);
}
let a = shell('Agent and model selection','Controls exposed by the bridge to an ACP client');
a += rect(82,220,540,454,'#172437','#30445b') + text(108,256,'Session configuration',20,'#edf5ff',700);
for (const [i,label,value] of [[0,'Orca agent','Codex'],[1,'Model','Orca default'],[2,'Reasoning effort','Model default']]) {
  const y=292+i*104;
  a += text(108,y,label,15,'#a7b9cf',600) + rect(108,y+12,488,48,'#0e1928','#41556e',8)
    + text(124,y+43,value,17) + text(560,y+42,'⌄',20,'#60e5c7');
}
a += text(108,644,'Available options depend on the selected agent.',14,'#9badc2');
a += rect(650,220,548,454,'#172437','#30445b') + text(676,256,'Agent choices',20,'#edf5ff',700);
for (const [i,name,detail] of [[0,'Codex','Orca-managed chat'],[1,'Kiro (direct ACP)','Local ACP process'],[2,'OpenCode (direct ACP)','Local ACP process']]) {
  const y=282+i*100;
  a += rect(674,y,500,84,i===0?'#153b3c':'#101c2b',i===0?'#48d9ba':'#30445b',9)
    + text(694,y+32,name,18,'#e9f3ff',600) + text(694,y+58,detail,14,'#9badc2');
}
a += text(676,644,'Examples shown for illustration.',14,'#9badc2');
writeFileSync('docs/agents.svg',wrap(a));

let b = shell('Choose a connection route','One bridge process can expose Orca-managed or direct ACP agents');
b += rect(82,275,280,300,'#172437','#30445b') + text(108,320,'ACP client',22,'#f2f6fc',700)
 + text(108,354,'JetBrains IDE',16,'#a7b9cf') + rect(108,388,228,48,'#0e1928','#41556e',8)
 + text(125,418,'Custom ACP agent',16) + text(108,528,'Starts Node + server.mjs',14,'#a7b9cf');
b += line(362,425,448,425,'#56e3c3') + rect(448,339,284,172,'#153b3c','#48d9ba')
 + text(475,392,'ACP Bridge',24,'#eafff9',700) + text(475,426,'Route selection',16,'#9fe7d8')
 + text(475,460,'orca · direct · both',15,'#9fe7d8');
b += '<path d="M732 425 H770 V320 H812 M770 425 V535 H812" stroke="#56e3c3" stroke-width="2" fill="none"/>';
for (const [y,title,sub,detail] of [[246,'Orca route','Orca CLI','Chats appear in Orca'],[462,'Direct ACP route','Local agent CLI','Runs in the IDE workspace']]) {
  b += rect(812,y,386,150,'#172437','#40556c') + text(838,y+39,title,21,'#f2f6fc',700)
    + text(838,y+75,sub,17,'#60e5c7') + text(838,y+110,detail,15,'#a7b9cf');
}
b += text(82,647,'Separate IDE configurations can keep the two agent menus independent.',16,'#a7b9cf');
writeFileSync('docs/routes.svg',wrap(b));
