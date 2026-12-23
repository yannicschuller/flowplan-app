// The App Store screenshots: a headline, the device, and real pieces of its
// screen lifted out as cards. Everything on them is cut from the captures of
// scripts/store-captures.mjs (tools/store-editor/public/screenshots/apple);
// only the three server names of the last picture are drawn.
//
//   npm run store:screenshots                              all languages
//   npm run store:screenshots -- --only "iphone-fr-[23]"   a part (<device>-<language>-<number>)
//   npm run store:screenshots -- --contact /tmp/review     also contact sheets
//
// Writes store/app-store/screenshots/<locale>/NN-name-<iphone-69|iphone-65|ipad-13>.png
// as PNG without alpha, compressed to a palette. The positions of the pieces (R,
// I) belong to these captures: after new captures, look at every picture and
// correct them. Chinese needs a system font (fonts-noto-cjk).
import { chromium } from "playwright";
import sharp from "sharp";
import fs from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({ options: { only: { type: "string", default: "" }, contact: { type: "string", default: "" }, chromium: { type: "string", default: process.env.CHROMIUM_PATH || "" } } });
const root = new URL("..", import.meta.url).pathname, P = `${root}tools/store-editor/public`;
// The language codes of the captures and the App Store's folders (fastlane deliver).
const STORE = { de: "de-DE", en: "en-US", fr: "fr-FR", "zh-Hans": "zh-Hans", es: "es-ES", hi: "hi", pl: "pl", "pt-PT": "pt-PT", ru: "ru" };
const b64=(f,m)=>`data:${m};base64,${fs.readFileSync(`${P}/${f}`).toString("base64")}`;
const W={iphone:1320,ipad:2064};
const cache={}; const src=(d,l,n)=>cache[d+l+n]??=b64(`screenshots/apple/${d}/${l}/${n}.png`,"image/png");
// A real piece of a capture (x, y, w, h in its pixels) drawn at scale s.
const cut=(d,l,n,[x,y,w,h],s)=>`<div style="width:${w*s}px;height:${h*s}px;background:url(${src(d,l,n)}) ${-x*s}px ${-y*s}px/${W[d]*s}px auto"></div>`;
const card=(inner,css,{pad=0,bg="#fdfcf8",r=44}={})=>`<div class="card" style="${css};padding:${pad}px;background:${bg};border-radius:${r}px">${inner}</div>`;
const C="left:50%;transform:translateX(-50%);";
const LANGS=Object.keys(STORE);
// Headlines: the deck's, with new ones for the second and third picture. *word* is emphasised.
const deck=JSON.parse(fs.readFileSync(`${P}/../app-store-screenshots.json`,"utf8")).slidesByDevice;
const NEW={1:{de:"Tippen.\n*Termin* steht.",en:"Just type it.\n*Date* set.",fr:"Tapez.\nLa *date* suit.","zh-Hans":"输入即可，\n*日期*自动设好。",es:"Escríbelo.\n*Fecha* lista.",hi:"बस लिखें।\n*तारीख* सेट।",pl:"Wpisz.\n*Termin* gotowy.","pt-PT":"Basta escrever.\n*Data* marcada.",ru:"Просто напишите.\n*Срок* задан."},
2:{de:"Zusammen schreiben.\n*Live.*",en:"Write together.\n*Live.*",fr:"Écrivez ensemble.\n*En direct.*","zh-Hans":"一起书写，\n*实时*同步。",es:"Escribir juntos.\n*En vivo.*",hi:"मिलकर लिखें।\n*लाइव।*",pl:"Piszcie razem.\n*Na żywo.*","pt-PT":"Escrevam em conjunto.\n*Em direto.*",ru:"Пишите вместе.\n*Вживую.*"}};
const text=(d,l,n)=>[deck[d][n].label[l],(NEW[n]?.[l]??deck[d][n].headline[l]).split("\n").map(t=>`<span>${t.replace(/\*(.+?)\*/g,"<em>$1</em>")}</span>`).join("")];
const by=(o)=>Object.fromEntries(LANGS.map((l)=>[l,o(l)]));
const two=(l)=>["en","zh-Hans","hi"].includes(l); // two lines of today's text instead of three
const homeY=(l)=>l=="zh-Hans"?1066:l=="ru"?1202:1132;
const typedW={de:812,en:860,es:868}, remY={de:1520,en:1520,fr:1520,es:1520,"zh-Hans":1308,hi:1308}, remW={de:900,en:1130,fr:1010,"zh-Hans":840,es:1070,hi:890,pl:980,"pt-PT":1110,ru:1050};
const short=(l)=>["zh-Hans","hi"].includes(l), old=(l)=>["de","en"].includes(l);
const inY={en:[868,1206,1472],"zh-Hans":[868,1204,1476],pl:[1144,1480,1752],ru:[1144,1480,1752]}, inbox=(k,h)=>by(l=>[66,(inY[l]??[1016,1352,1624])[k],1070,k==2&&short(l)?132:h]);
const paraY=(l)=>l=="fr"?1242:1118, tipY=(l)=>l=="fr"?1570:short(l)?1358:1446;
const R={ // pieces on the iPhone captures
 doc:by(l=>[64,homeY(l),574,528]), proj:by(l=>[681,homeY(l),572,528]), wb:by(l=>[64,homeY(l)+569,574,528]),
 typed:by(l=>[80,short(l)?958:1014,typedW[l]??845,l=="de"?322:300]), rem:by(l=>[72,remY[l]??1364,remW[l],170]),
 para:by(l=>[64,paraY(l),1180,short(l)?176:262]), tip:by(l=>[84,tipY(l),1150,short(l)?220:308]), call:[0,540,1320,136],
 today:{de:[80,230,1162,538]}, w1:{de:[80,2126,508,506]}, w2:{de:[733,2126,508,506]},
 n1:inbox(0,192), n2:inbox(1,132), n3:inbox(2,196),
 news:by(l=>[72,1730,794,old(l)?528:432]), day:by(l=>[66,1164,1188,two(l)?360:420]), s1:by(l=>[66,two(l)?1596:1656,576,180]), s2:by(l=>[678,two(l)?1596:1656,576,180])};
const wbY=(l)=>["zh-Hans","es","hi","pl"].includes(l)?1091:1112, popX={de:628,en:1034,fr:978,"zh-Hans":738,es:1054,hi:712,pl:880,"pt-PT":980,ru:948};
const I={ // pieces on the iPad captures
 onb:by(l=>[1115,["en","zh-Hans","hi"].includes(l)?892:953,532,old(l)?322:262]), notes:by(l=>[570,wbY(l),588,474]), flow:by(l=>[1236,wbY(l),588,474]), mind:by(l=>[566,wbY(l)+592,488,252]),
 com:by(l=>[popX[l]+27,short(l)?1032:1100,615,165]), time:by(l=>[505,l=="ru"?977:905,1505,760]),
 r1:{de:[504,528,1150,56]}, next:{de:[1062,146,882,408]}, today:{de:[122,146,882,408]}, cockpit:{de:[122,1540,882,410]}, chat:{de:[1062,1540,882,410]}, hab:{de:[1532,2010,410,410]}, prog:{de:[122,2010,410,410]}};
const pills=(k)=>["app.flowplan.org|#4146e6|1","team.example.org|#2f7d6b|","home.example.net|#d9643a|"].map((s,i)=>{const [h,c,on]=s.split("|");return `<div class="pill" style="font-size:${64*k}px;padding:${44*k}px ${56*k}px;gap:${34*k}px;border-radius:${48*k}px;width:${1130*k}px;margin-left:${[-20,30,-5][i]*k}px;transform:rotate(${[-2.5,1.5,-1][i]}deg)"><i style="width:${50*k}px;height:${50*k}px;background:${c}"></i>${h}${on?`<svg width="${64*k}" height="${64*k}" viewBox="0 0 24 24" fill="none" stroke="#4146e6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4.5 4.5L19 7"/></svg>`:""}</div>`}).join("");
const phone=(l,n)=>`<div class="phone"><img src="${src("iphone",l,n)}"></div>`, pad=(l,n)=>`<div class="pad"><img src="${src("ipad",l,n)}"></div>`;
const c=(d,l,n,r,s)=>cut(d,l,n,Array.isArray(r)?r:r[l],s);
// Behind lifted cards: no second copy of the same rows between them.
const blank=(top,h)=>`<div style="position:absolute;left:200px;width:920px;top:${top}px;height:${h}px;background:#fdfcf8"></div>`;
const G="#f4f3ee", K="outline:7px solid #4146e6;";
const inTop=(l)=>Math.round(790+R.n1[l][1]*.706);
const iphone=[
l=>["blue",phone(l,"home")+card(c("iphone",l,"home",R.doc,1.12),"left:14px;top:1640px;transform:rotate(-3deg)")+card(c("iphone",l,"home",R.proj,1.12),"right:14px;top:1690px;transform:rotate(2.5deg)")],
l=>["paper",phone(l,"tasks")+blank(1960,["fr","es"].includes(l)?385:150)+card(c("iphone",l,"tasks",R.typed,l=="de"?1.4:l=="en"?1.32:1.35),C+K+`top:${l=="de"||short(l)?1545:1590}px`,{pad:26,bg:G})+card(c("iphone",l,"tasklist",R.rem,Math.min(1.12,1085/remW[l])),C+`top:${short(l)?2017:2062}px`,{pad:30,bg:G})],
l=>["lilac",phone(l,"together")+card(c("iphone",l,"together",R.para,1),`left:36px;top:${l=="fr"?1680:1590}px`,{pad:22})+card(c("iphone",l,"together",R.tip,1),`right:30px;top:${l=="fr"?2015:short(l)?1838:1925}px`,{pad:20,bg:"#e9f0e7"})+card(c("iphone",l,"chat",R.call,.9),C+"top:2440px",{pad:16,bg:"#ebe9fb"})],
l=>["night",l=="de"?phone(l,"widgets")+card(c("iphone",l,"widgets",R.today,1.04),C+"top:1000px",{r:78})+card(c("iphone",l,"widgets",R.w1,1.1),"left:36px;top:2240px;transform:rotate(-2deg)",{r:78})+card(c("iphone",l,"widgets",R.w2,1.1),"right:36px;top:2270px;transform:rotate(2deg)",{r:78})
 :phone(l,"inbox")+blank(884+R.n1[l][1]*.706-20,(R.n3[l][1]+R.n3[l][3]-R.n1[l][1])*.706+30)+card(c("iphone",l,"inbox",R.n1,1.06),`left:30px;top:${inTop(l)}px`,{pad:34})+card(c("iphone",l,"inbox",R.n2,1.06),`right:30px;top:${inTop(l)+294}px`,{pad:34})+card(c("iphone",l,"inbox",R.n3,1.06),`left:30px;top:${inTop(l)+523}px`,{pad:34})],
l=>["paper",phone(l,"board")+card(c("iphone",l,"board",R.news,1.1),"left:26px;top:1800px;transform:rotate(-2.5deg)")+card(c("ipad",l,"board",I.onb,1.55),"right:22px;top:2300px;transform:rotate(2deg)",{r:36})],
l=>["blue",phone(l,"whiteboard")+card(c("ipad",l,"whiteboard",I.notes,1.42),"left:24px;top:1360px;transform:rotate(-3deg)",{bg:"#e6f4fd"})+card(c("ipad",l,"whiteboard",I.flow,1.42),"right:20px;top:1800px;transform:rotate(2.5deg)",{bg:"#ebfbec"})+card(c("ipad",l,"whiteboard",I.mind,1.7),"left:50px;top:2350px;transform:rotate(-1.5deg)",{pad:20,bg:"#fbfcfe"})],
l=>["lilac",phone(l,"plan")+blank(2045,two(l)?255:300)+card(c("iphone",l,"plan",R.day,1.04),C+"top:1700px")+card(c("iphone",l,"plan",R.s1,1.06),`left:42px;top:${two(l)?2095:2160}px`)+card(c("iphone",l,"plan",R.s2,1.06),`right:42px;top:${two(l)?2095:2160}px`)],
l=>["night",phone(l,"home")+`<div class="pills" style="top:1500px">${pills(1)}</div>`]];
const ipad=[
l=>["blue",pad(l,"home")+card(c("iphone",l,"home",R.doc,1.08),"left:50px;top:1230px;transform:rotate(-2.5deg)")+card(c("iphone",l,"home",R.proj,1.08),C+"top:1290px")+card(c("iphone",l,"home",R.wb,1.08),"right:50px;top:1230px;transform:rotate(2.5deg)")],
l=>["paper",pad(l,"tasks")+card(c("iphone",l,"tasks",R.typed,l=="de"?1.8:l=="en"?1.7:1.74),C+K+"top:1150px",{pad:36,bg:G})+card(c("iphone",l,"tasklist",R.rem,Math.min(1.5,1412/remW[l])),C+"top:1850px",{pad:40,bg:G})],
l=>["lilac",pad(l,"together")+card(c("iphone",l,"together",R.para,1.22),"left:70px;top:1210px",{pad:30})+card(c("iphone",l,"together",R.tip,1.22),"right:70px;top:1610px",{pad:26,bg:"#e9f0e7"})+card(c("ipad",l,"together",I.com,1.85),"left:130px;top:2070px;outline:5px solid #e8c558",{pad:40})],
l=>["night",l=="de"?pad(l,"widgets")+card(c("ipad",l,"widgets",I.today,1.08),"left:40px;top:960px",{r:64})+card(c("ipad",l,"widgets",I.next,1.08),"right:40px;top:960px",{r:64})+card(c("iphone",l,"widgets",R.w1,1.12),"left:90px;top:2110px;transform:rotate(-2deg)",{r:78})+card(c("ipad",l,"widgets",I.hab,1.39),C+"top:2140px",{r:78})+card(c("iphone",l,"widgets",R.w2,1.12),"right:90px;top:2110px;transform:rotate(2deg)",{r:78})
 :pad(l,"inbox")+card(c("iphone",l,"inbox",R.n1,1.3),"left:110px;top:1090px",{pad:44})+card(c("iphone",l,"inbox",R.n2,1.3),"right:110px;top:1460px",{pad:44})+card(c("iphone",l,"inbox",R.n3,1.3),"left:110px;top:1750px",{pad:44})],
l=>["paper",pad(l,"board")+card(c("iphone",l,"board",R.news,1.22),"left:60px;top:1440px;transform:rotate(-2.5deg)")+card(c("ipad",l,"board",I.onb,1.9),"right:56px;top:1720px;transform:rotate(2deg)",{r:42})],
l=>["blue",pad(l,"whiteboard")+card(c("ipad",l,"whiteboard",I.notes,1.6),"left:56px;top:1130px;transform:rotate(-2.5deg)",{bg:"#e6f4fd"})+card(c("ipad",l,"whiteboard",I.flow,1.6),"right:56px;top:1230px;transform:rotate(2.5deg)",{bg:"#ebfbec"})+card(c("ipad",l,"whiteboard",I.mind,2.1),C+"top:2030px",{pad:30,bg:"#fbfcfe"})],
l=>["lilac",pad(l,"plan")+card(c("ipad",l,"plan",I.time,1.24),C+"top:1300px",{r:36})+card(c("ipad",l,"board",I.onb,1.6),"right:120px;top:2190px;transform:rotate(1.5deg)",{r:36})],
l=>["night",pad(l,"home")+`<div class="pills" style="top:1330px">${pills(1.3)}</div>`]];
const icon=b64("app-icon.png","image/png");
const css=`@font-face{font-family:IT;src:url(${b64("fonts/brand/inter-tight-latin-wght-normal.woff2","font/woff2")});font-weight:100 900}
@font-face{font-family:IS;font-style:italic;src:url(${b64("fonts/brand/instrument-serif-latin-400-italic.woff2","font/woff2")})}
${["latin-ext","cyrillic"].map(x=>`@font-face{font-family:IT${x[0]};src:url(${b64(`fonts/brand/inter-tight-${x}-wght-normal.woff2`,"font/woff2")});font-weight:100 900}`).join("")}@font-face{font-family:ISl;font-style:italic;src:url(${b64("fonts/brand/instrument-serif-latin-ext-400-italic.woff2","font/woff2")})}@font-face{font-family:ND;src:url(${b64("fonts/brand/noto-sans-devanagari-devanagari-wght-normal.woff2","font/woff2")});font-weight:100 900}
*{box-sizing:border-box;margin:0}.p{position:relative;overflow:hidden;font-family:IT,ITl,ITc,ND,"Noto Sans CJK SC";color:#17172b}.iphone{width:1320px;height:2868px}.ipad{width:2064px;height:2752px}
.paper{background:linear-gradient(#fbfaf6,#efedf9)}.lilac{background:linear-gradient(#e9e8fd,#d5d4fa)}.blue{background:linear-gradient(#4146e6,#2a2ebd)}.night{background:linear-gradient(#14143a,#08081c)}.blue,.night{color:#fff}
header{position:absolute;top:190px;left:40px;right:40px;text-align:center}small{display:block;font-size:40px;font-weight:650;letter-spacing:.08em;color:#4146e6;margin-bottom:44px}
h1{font-size:146px;line-height:1.04;font-weight:780;letter-spacing:-.035em;text-wrap:balance}h1 span{display:table;margin:0 auto;white-space:nowrap}.s h1 span{white-space:normal;display:block}.s h1{font-size:128px}em{font:italic 400 1.14em/0.9 IS,ISl;letter-spacing:-.02em;color:#4146e6}
[lang=ru] em,[lang=hi] em,[lang=zh-Hans] em{font:inherit;letter-spacing:inherit}[lang=hi] h1{line-height:1.22;letter-spacing:-.01em}[lang=zh-Hans] h1{letter-spacing:0;line-height:1.14}
.ipad header{top:150px}.ipad small{font-size:46px}.ipad h1,.ipad .s h1{font-size:176px}
.blue small,.night small{color:#d9daff}.blue em{color:#ffd9a8}.night em{color:#a9acff}
.phone,.pad{position:absolute;border:24px solid #0d0d12;overflow:hidden;background:#fdfcf8;box-shadow:0 50px 120px rgba(20,20,70,.28)}.phone{left:170px;top:860px;width:980px;border-radius:150px}.phone img{display:block;width:100%;border-radius:126px}
.pad{left:232px;top:780px;width:1600px;border-width:36px;border-radius:92px}.pad img{display:block;width:100%;border-radius:56px}.night .phone,.night .pad{box-shadow:0 0 0 3px #3a3a5e,0 50px 160px rgba(90,95,255,.35)}
.card{position:absolute;overflow:hidden;color:#17172b;box-shadow:0 14px 34px rgba(20,20,70,.16),0 50px 110px rgba(20,20,70,.30)}
.pills{position:absolute;left:0;right:0;display:grid;justify-items:center;gap:44px}.pill{display:flex;align-items:center;background:#fdfcf8;color:#17172b;font-weight:680;letter-spacing:-.02em;box-shadow:0 14px 34px rgba(8,8,40,.3),0 50px 110px rgba(8,8,40,.45)}.pill i{border-radius:50%}.pill svg{margin-left:auto}`;
const NAMES=["home","tasks","together","glance","board","whiteboard","plan","servers"];
const storePng=(image)=>image.removeAlpha().toColourspace("srgb").png({palette:true,colours:256,quality:92,dither:.8,effort:7,compressionLevel:9}).toBuffer();
// The 6.5" picture is the 6.9" one at its width; the extra 12 px come off the bottom.
async function save(l,n,d,shot){ const at=`${root}store/app-store/screenshots/${STORE[l]}/0${n+1}-${NAMES[n]}-`; fs.mkdirSync(`${root}store/app-store/screenshots/${STORE[l]}`,{recursive:true});
 if(d=="ipad") return fs.writeFileSync(`${at}ipad-13.png`,await storePng(sharp(shot)));
 fs.writeFileSync(`${at}iphone-69.png`,await storePng(sharp(shot)));
 fs.writeFileSync(`${at}iphone-65.png`,await storePng(sharp(await sharp(shot).resize({width:1284}).extract({left:0,top:0,width:1284,height:2778}).png().toBuffer()))); }
const b=await chromium.launch(args.chromium?{executablePath:args.chromium,args:["--no-sandbox"]}:{});
async function draw(d,l){ const [set,width,height]=d=="iphone"?[iphone,1320,2868]:[ipad,2064,2752];
 const wanted=NAMES.map((_,n)=>n).filter(n=>!args.only||`${d}-${l}-${n+1}`.match(args.only)); if(!wanted.length) return;
 const pg=await b.newPage({viewport:{width,height}});
 for(const n of wanted){ const [bg,inner]=set[n](l), [k,hd]=text(d,l,n);
  await pg.setContent(`<style>${css}</style><section lang="${l}" class="p ${d} ${bg}"><header class="${l=="de"&&n==2?"s":""}"><small>${k}</small><h1>${hd}</h1></header>${inner}</section>`);
  // A headline line that is too wide makes the headline smaller, never a third line.
  await pg.evaluate(async()=>{ await document.fonts.ready; const h=document.querySelector("h1"), max=h.parentElement.clientWidth; if(h.closest(".s")) return; for(let z=parseFloat(getComputedStyle(h).fontSize);z>90&&[...h.children].some(x=>x.offsetWidth>max);z-=2) h.style.fontSize=z+"px"; });
  await save(l,n,d,await pg.screenshot()); }
 await pg.close(); }
// Four pages at a time, one device and language each.
const jobs=LANGS.flatMap(l=>[["iphone",l],["ipad",l]]);
await Promise.all(Array.from({length:4},async()=>{ while(jobs.length) await draw(...jobs.shift()); }));
await b.close();
if(args.contact){ fs.mkdirSync(args.contact,{recursive:true}); for(const slot of ["iphone-69","ipad-13"]) for(const l of LANGS){
 const w=slot=="ipad-13"?600:460, h=slot=="ipad-13"?800:1000, shots=await Promise.all(NAMES.map((name,n)=>sharp(`${root}store/app-store/screenshots/${STORE[l]}/0${n+1}-${name}-${slot}.png`).resize(w,h).toBuffer()));
 await sharp({create:{width:8*(w+20)+20,height:h+40,channels:3,background:"#d9d6cf"}}).composite(shots.map((input,i)=>({input,left:20+i*(w+20),top:20}))).png().toFile(`${args.contact}/${STORE[l]}-${slot}.png`); } }
