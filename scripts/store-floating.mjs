// Draft of the App Store pictures in the "floating UI" look: headline, device and real pieces
// of the captures lifted out of it. node scripts/store-floating.mjs tools/store-editor/public <out> [filter]
import { createRequire } from "node:module"; import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const P=process.argv[2], OUT=process.argv[3];
const b64=(f,m)=>`data:${m};base64,${fs.readFileSync(`${P}/${f}`).toString("base64")}`;
const W={iphone:1320,ipad:2064};
const cache={}; const src=(d,l,n)=>cache[d+l+n]??=b64(`screenshots/apple/${d}/${l}/${n}.png`,"image/png");
// A real piece of a capture (x, y, w, h in its pixels) drawn at scale s.
const cut=(d,l,n,[x,y,w,h],s)=>`<div style="width:${w*s}px;height:${h*s}px;background:url(${src(d,l,n)}) ${-x*s}px ${-y*s}px/${W[d]*s}px auto"></div>`;
const card=(inner,css,{pad=0,bg="#fdfcf8",r=44}={})=>`<div class="card" style="${css};padding:${pad}px;background:${bg};border-radius:${r}px">${inner}</div>`;
const C="left:50%;transform:translateX(-50%);";
const T={iphone:{de:[["OPEN SOURCE · SELBST GEHOSTET","Alles an einem Ort.<br>Auf <em>deinem</em> Server."],["MEINE AUFGABEN","Tippen.<br><em>Termin</em> steht."],["LIVE ZUSAMMEN","Zusammen schreiben.<br><em>Live.</em>"],["WIDGETS IN DEINER FARBE","Dein Tag,<br><em>auf einen Blick</em>."],["DATENBANKEN","Jedes Projekt<br><em>im Blick</em>."],["WHITEBOARD","Platz für<br><em>große</em> Ideen."],["JOURNAL","Dein Journal.<br><em>Jeden</em> Tag."],["PROFILE","Eine App.<br><em>Alle</em> deine Server."]],
en:[["OPEN SOURCE · SELF-HOSTED","All in one place.<br>On <em>your</em> server."],["MY TASKS","Just type it.<br><em>Date</em> set."],["LIVE TOGETHER","Write together.<br><em>Live.</em>"],["INBOX","Never miss<br>a <em>mention</em>."],["DATABASES","Every project,<br><em>at a glance</em>."],["WHITEBOARD","Room for<br><em>big</em> ideas."],["JOURNAL","A journal<br>for <em>every</em> day."],["PROFILES","One app.<br><em>All</em> your servers."]]}};
T.ipad={de:[...T.iphone.de],en:[...T.iphone.en]}; T.ipad.de[6]=["ZEITLEISTE","Pläne, die<br><em>aufgehen</em>."]; T.ipad.en[6]=["TIMELINE","Plans that<br><em>hold up</em>."];
const R={ // pieces on the iPhone captures
 doc:{de:[64,1132,572,528],en:[66,1132,576,528]}, proj:{de:[680,1132,572,528],en:[682,1132,572,528]}, wb:{de:[64,1700,572,528],en:[66,1702,576,528]},
 typed:{de:[80,1014,812,322],en:[80,1014,860,300]}, rem:{de:[72,1520,900,170],en:[72,1520,1130,170]},
 para:[64,1118,1180,262], tip:[84,1446,1150,308], call:[0,540,1320,136],
 today:{de:[80,230,1162,538]}, w1:{de:[80,2126,508,506]}, w2:{de:[733,2126,508,506]},
 n1:{en:[66,868,1070,192]}, n2:{en:[66,1206,1070,132]}, n3:{en:[66,1472,1070,196]},
 news:{de:[72,1730,794,528],en:[72,1730,794,528]}, day:{de:[66,1164,1188,420],en:[66,1164,1188,360]},
 s1:{de:[66,1656,576,180],en:[66,1596,576,180]}, s2:{de:[678,1656,576,180],en:[678,1596,576,180]}, s3:{de:[66,1872,576,180],en:[66,1812,576,180]}};
const I={ // pieces on the iPad captures
 onb:{de:[1115,953,532,322],en:[1115,892,532,322]}, notes:[570,1112,588,474], flow:[1236,1112,588,474], mind:[566,1704,488,252],
 com:{de:[655,1100,615,165],en:[1062,1100,615,165]}, time:[505,905,1505,760],
 r1:{de:[504,528,1150,56]}, next:{de:[1062,146,882,408]}, today:{de:[122,146,882,408]}, cockpit:{de:[122,1540,882,410]}, chat:{de:[1062,1540,882,410]}, hab:{de:[1532,2010,410,410]}, prog:{de:[122,2010,410,410]}};
const pills=(k)=>["app.flowplan.org|#4146e6|1","team.example.org|#2f7d6b|","home.example.net|#d9643a|"].map((s,i)=>{const [h,c,on]=s.split("|");return `<div class="pill" style="font-size:${64*k}px;padding:${44*k}px ${56*k}px;gap:${34*k}px;border-radius:${48*k}px;width:${1130*k}px;margin-left:${[-20,30,-5][i]*k}px;transform:rotate(${[-2.5,1.5,-1][i]}deg)"><i style="width:${50*k}px;height:${50*k}px;background:${c}"></i>${h}${on?`<svg width="${64*k}" height="${64*k}" viewBox="0 0 24 24" fill="none" stroke="#4146e6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4.5 4.5L19 7"/></svg>`:""}</div>`}).join("");
const phone=(l,n)=>`<div class="phone"><img src="${src("iphone",l,n)}"></div>`, pad=(l,n)=>`<div class="pad"><img src="${src("ipad",l,n)}"></div>`;
const c=(d,l,n,r,s)=>cut(d,l,n,Array.isArray(r)?r:r[l],s);
// Behind lifted cards: no second copy of the same rows between them.
const blank=(top,h)=>`<div style="position:absolute;left:200px;width:920px;top:${top}px;height:${h}px;background:#fdfcf8"></div>`;
const G="#f4f3ee", K="outline:7px solid #4146e6;";
const iphone=[
l=>["blue",phone(l,"home")+card(c("iphone",l,"home",R.doc,1.12),"left:14px;top:1640px;transform:rotate(-3deg)")+card(c("iphone",l,"home",R.proj,1.12),"right:14px;top:1690px;transform:rotate(2.5deg)")],
l=>["paper",phone(l,"tasks")+card(c("iphone",l,"tasks",R.typed,l=="de"?1.4:1.32),C+K+`top:${l=="de"?1548:1590}px`,{pad:26,bg:G})+card(c("iphone",l,"tasklist",R.rem,l=="de"?1.12:.96),C+"top:2062px",{pad:30,bg:G})],
l=>["lilac",phone(l,"together")+card(c("iphone",l,"together",R.para,1),"left:36px;top:1590px",{pad:22})+card(c("iphone",l,"together",R.tip,1),"right:30px;top:1925px",{pad:20,bg:"#e9f0e7"})+card(c("iphone",l,"chat",R.call,.9),C+"top:2440px",{pad:16,bg:"#ebe9fb"})],
l=>["night",l=="de"?phone(l,"widgets")+card(c("iphone",l,"widgets",R.today,1.04),C+"top:1000px",{r:78})+card(c("iphone",l,"widgets",R.w1,1.1),"left:36px;top:2240px;transform:rotate(-2deg)",{r:78})+card(c("iphone",l,"widgets",R.w2,1.1),"right:36px;top:2270px;transform:rotate(2deg)",{r:78})
 :phone(l,"inbox")+blank(1480,600)+card(c("iphone",l,"inbox",R.n1,1.06),"left:30px;top:1403px",{pad:34})+card(c("iphone",l,"inbox",R.n2,1.06),"right:30px;top:1697px",{pad:34})+card(c("iphone",l,"inbox",R.n3,1.06),"left:30px;top:1926px",{pad:34})],
l=>["paper",phone(l,"board")+card(c("iphone",l,"board",R.news,1.1),"left:26px;top:1800px;transform:rotate(-2.5deg)")+card(c("ipad",l,"board",I.onb,1.55),"right:22px;top:2300px;transform:rotate(2deg)",{r:36})],
l=>["blue",phone(l,"whiteboard")+card(c("ipad",l,"whiteboard",I.notes,1.42),"left:24px;top:1360px;transform:rotate(-3deg)",{bg:"#e6f4fd"})+card(c("ipad",l,"whiteboard",I.flow,1.42),"right:20px;top:1800px;transform:rotate(2.5deg)",{bg:"#ebfbec"})+card(c("ipad",l,"whiteboard",I.mind,1.7),"left:50px;top:2350px;transform:rotate(-1.5deg)",{pad:20,bg:"#fbfcfe"})],
l=>["lilac",phone(l,"plan")+blank(2045,l=="de"?300:255)+card(c("iphone",l,"plan",R.day,1.04),C+"top:1700px")+card(c("iphone",l,"plan",R.s1,1.06),`left:42px;top:${l=="de"?2160:2095}px`)+card(c("iphone",l,"plan",R.s2,1.06),`right:42px;top:${l=="de"?2160:2095}px`)],
l=>["night",phone(l,"home")+`<div class="pills" style="top:1500px">${pills(1)}</div>`]];
const ipad=[
l=>["blue",pad(l,"home")+card(c("iphone",l,"home",R.doc,1.08),"left:50px;top:1230px;transform:rotate(-2.5deg)")+card(c("iphone",l,"home",R.proj,1.08),C+"top:1290px")+card(c("iphone",l,"home",R.wb,1.08),"right:50px;top:1230px;transform:rotate(2.5deg)")],
l=>["paper",pad(l,"tasks")+card(c("iphone",l,"tasks",R.typed,l=="de"?1.8:1.7),C+K+"top:1150px",{pad:36,bg:G})+card(c("iphone",l,"tasklist",R.rem,l=="de"?1.5:1.25),C+"top:1850px",{pad:40,bg:G})],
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
*{box-sizing:border-box;margin:0}.p{position:relative;overflow:hidden;font-family:IT;color:#17172b}.iphone{width:1320px;height:2868px}.ipad{width:2064px;height:2752px}
.paper{background:linear-gradient(#fbfaf6,#efedf9)}.lilac{background:linear-gradient(#e9e8fd,#d5d4fa)}.blue{background:linear-gradient(#4146e6,#2a2ebd)}.night{background:linear-gradient(#14143a,#08081c)}.blue,.night{color:#fff}
header{position:absolute;top:190px;left:40px;right:40px;text-align:center}small{display:block;font-size:40px;font-weight:650;letter-spacing:.08em;color:#4146e6;margin-bottom:44px}
h1{font-size:146px;line-height:1.04;font-weight:780;letter-spacing:-.035em;text-wrap:balance}.s h1{font-size:128px}em{font:italic 400 1.14em/0.9 IS;letter-spacing:-.02em;color:#4146e6}
.ipad header{top:150px}.ipad small{font-size:46px}.ipad h1,.ipad .s h1{font-size:176px}
.blue small,.night small{color:#d9daff}.blue em{color:#ffd9a8}.night em{color:#a9acff}
.phone,.pad{position:absolute;border:24px solid #0d0d12;overflow:hidden;background:#fdfcf8;box-shadow:0 50px 120px rgba(20,20,70,.28)}.phone{left:170px;top:860px;width:980px;border-radius:150px}.phone img{display:block;width:100%;border-radius:126px}
.pad{left:232px;top:780px;width:1600px;border-width:36px;border-radius:92px}.pad img{display:block;width:100%;border-radius:56px}.night .phone,.night .pad{box-shadow:0 0 0 3px #3a3a5e,0 50px 160px rgba(90,95,255,.35)}
.card{position:absolute;overflow:hidden;color:#17172b;box-shadow:0 14px 34px rgba(20,20,70,.16),0 50px 110px rgba(20,20,70,.30)}
.pills{position:absolute;left:0;right:0;display:grid;justify-items:center;gap:44px}.pill{display:flex;align-items:center;background:#fdfcf8;color:#17172b;font-weight:680;letter-spacing:-.02em;box-shadow:0 14px 34px rgba(8,8,40,.3),0 50px 110px rgba(8,8,40,.45)}.pill i{border-radius:50%}.pill svg{margin-left:auto}`;
const NAMES=["home","tasks","together","glance","board","whiteboard","plan","servers"], only=process.argv[4];
const b=await chromium.launch(); 
await Promise.all([["iphone",iphone,1320,2868],["ipad",ipad,2064,2752]].map(async([d,set,w,h])=>{ const pg=await b.newPage({viewport:{width:w,height:h}});
 for(const l of ["de","en"]) for(let n=0;n<8;n++){ if(only&&!`${d}-${l}-${n+1}`.match(only)) continue; const [bg,inner]=set[n](l); const [k,hd]=T[d][l][n];
  await pg.setContent(`<style>${css}</style><section class="p ${d} ${bg}"><header class="${l=="de"&&n==2?"s":""}"><small>${k}</small><h1>${hd}</h1></header>${inner}</section>`); await pg.evaluate(()=>document.fonts.ready); await pg.screenshot({path:`${OUT}/${l}-0${n+1}-${NAMES[n]}-${d}.png`}); } }));
await b.close();
