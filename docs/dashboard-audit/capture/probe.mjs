import { chromium } from 'playwright';
import * as F from './fixture.mjs';
const BASE='http://127.0.0.1:4175';
const ALL=F.visitsFor(120,9); const me=F.people[0];
const user={...me,id:me._id,type:'internal',pinnedTabs:[],permissions:['view_dashboard','view_customers','view_branch_visits','add_visits','edit_own_visits','view_team_calendar','view_goals']};
const b=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--no-sandbox','--disable-gpu','--no-zygote']});
const ctx=await b.newContext({viewport:{width:1440,height:900},timezoneId:'America/Los_Angeles',permissions:['geolocation'],geolocation:{latitude:47.6,longitude:-122.3},serviceWorkers:'block'});
const page=await ctx.newPage(); await page.clock.setFixedTime(new Date('2026-12-22T15:00:00-08:00'));
await page.routeWebSocket('**/socket.io/**',s=>s.close());
const days={'1day':0,'7days':7,'30days':30,'90days':90};
const calls=[];
await page.route(`${BASE}/api/**`,r=>{const u=new URL(r.request().url());const p=u.pathname,q=u.searchParams;calls.push(p+u.search);const j=(x)=>r.fulfill({json:x});
 if(p==='/api/auth/verify')return j({valid:true,authType:'admin'}); if(p==='/api/user/me')return j(user); if(p==='/api/salesreps')return j({data:F.people});
 if(p==='/api/visit-types')return j(F.visitTypes);
 if(p==='/api/dashboard/visits'){ if(q.get('filterType'))return j(ALL); const d=days[q.get('timeRange')]??999; const s=new Date('2026-12-22T12:00:00Z'); s.setUTCDate(s.getUTCDate()-d); return j(ALL.filter(v=>v.date>=s.toISOString().slice(0,10)));}
 if(p==='/api/dashboard/stats')return j({visits:0,resources:0,followUp:0}); if(p==='/api/dashboard/followups/panel')return j([]);
 return j([]);});
await page.goto(`${BASE}/sales?tab=dashboard&dtab=visits`); await page.waitForSelector('.dfx-card-value'); await page.waitForTimeout(800);
await page.getByRole('button',{name:'30 days'}).click(); await page.waitForTimeout(800);
const showing=async()=>page.locator('.spag-root, .spag-count, [class*=spag]').first().textContent().catch(()=>null);
console.log('30 days:',await showing());
await page.getByRole('button',{name:'Page 4',exact:true}).click(); await page.waitForTimeout(400);
console.log('page 3:',await showing());
await page.getByLabel('Search visits').fill('Pinecrest'); await page.waitForTimeout(600);
console.log('after search:',await showing(), 'rows:', await page.locator('[aria-label="Sales visits"] > li').count());
await page.screenshot({path:'./out/probe-search-on-page3.png'});
// focus ring on a tile and a range button
await page.getByLabel('Search visits').fill(''); await page.waitForTimeout(300);
await page.locator('.dfx-card').nth(1).focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
await page.screenshot({path:'./out/probe-focus-tile.png',clip:{x:100,y:110,width:1320,height:130}});
await page.getByRole('button',{name:'7 days'}).focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
await page.screenshot({path:'./out/probe-focus-range.png',clip:{x:900,y:30,width:520,height:70}});
// request count when switching range 3 times quickly
calls.length=0; for(const n of ['7 days','90 days','Today']){await page.getByRole('button',{name:n,exact:true}).click();} await page.waitForTimeout(1500);
console.log('requests after 3 quick range clicks:', calls.filter(c=>c.startsWith('/api/dashboard')||c.startsWith('/api/schedule')).length);
console.log(calls.filter(c=>c.startsWith('/api/dashboard')).join('\n'));
// tab switch requests
calls.length=0; await page.locator('.dfx-card').nth(2).click(); await page.waitForTimeout(1200); console.log('switch to follow-ups:', calls.join(' | '));
calls.length=0; await page.locator('.dfx-card').nth(0).click(); await page.waitForTimeout(1200); console.log('back to visits:', calls.join(' | '));
await b.close();
