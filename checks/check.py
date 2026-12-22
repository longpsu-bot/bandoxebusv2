"""Exercise the running local application with Chromium."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import sys,zipfile,io,time,os
from xml.etree import ElementTree as ET

out=Path(__file__).parent
errors=[]
def test():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist'])
        try:
            p=browser.new_page(viewport={'width':1440,'height':900},accept_downloads=True)
            p.set_default_timeout(10000)
            def issue(t):
                errors.append(t);print('ERROR',str(t)[:320],flush=True)
            p.on('pageerror',lambda e:issue(e))
            p.on('console',lambda m:issue(m.text) if m.type=='error' else None)
            base=os.environ.get('TEST_URL','http://127.0.0.1:8746/').rstrip('/')+'/'
            p.on('request',lambda r:issue(r.url) if r.url.startswith('http') and (not r.url.startswith(base) or r.method!='GET') else None)
            p.goto(base,wait_until='domcontentloaded',timeout=60000)
            loc=p.locator
            def click(q):loc(q).first.click()
            def photo(name):
                p.wait_for_timeout(2350 if name in ['ward','road','island','walk'] or name.startswith('metro') else 1000)
                p.screenshot(path=out/(name+'.png'),timeout=25000)
            def state(label):print(label,loc('h1').inner_text(),loc('.stats').inner_text().replace('\n',' '),flush=True)
            def search(k):
                loc('.search input').fill(k)
                p.wait_for_timeout(170)
                loc('.search input').press('Enter')
            loc('.row').first.wait_for(timeout=60000);loc('.loading').wait_for(state='hidden',timeout=60000)
            p.wait_for_load_state('networkidle',timeout=60000)
            state('initial')
            assert '393.492,7' in loc('.stats').inner_text()
            assert loc('.stats b').all_text_contents()[:2]==['181','5.918']
            assert not any(x in loc('body').inner_text() for x in ('eBMS','GoAFC','Nguồn dữ liệu'))
            photo('desktop')
            expect(loc('.legend .trunkLine')).to_be_visible()
            click('.sourceBtn');click('[data-color="routes"]')
            expect(loc('.legend .palette')).to_be_visible()
            click('.sourceBtn');click('[data-color="group"]')
            expect(loc('.legend .trunkLine')).to_be_visible()
            expect(loc('.legend img[alt="Ga metro"]')).to_have_count(1)
            expect(loc('.legend img[alt="Bến xe"]')).to_have_count(1)
            if 'quick' not in sys.argv and 'metro' not in sys.argv:
                # Verify a shared one-way segment of Võ Văn Tần at street level.
                p.mouse.move(491,500)
                p.mouse.down();p.mouse.move(506,437,steps=7);p.wait_for_timeout(310);p.mouse.up()
                p.wait_for_timeout(440)
                for _ in range(6):
                    click('button[title="Phóng to"]')
                    p.wait_for_timeout(620)
                p.wait_for_timeout(2100)
                p.mouse.click(520,392)
                expect(loc('.sectionHead')).to_contain_text('Võ Văn Tần')
                codes=['05','06','14','DL01','DL02','DL05']
                expect(loc('.sectionRows .badge')).to_have_text(codes)
                photo('corridor')
                click('.sectionRows button')
                expect(loc('h1')).to_have_text('Tuyến 05')
                expect(loc('.dirs .active')).to_have_text('Lượt về')
                click('.layerBtn')
                expect(loc('.layerDrop button').first.locator('i.checked')).to_have_count(0)
                click('.layerBtn')
                photo('corridor-route')
                click('.title button')
                expect(loc('.sectionRows .badge')).to_have_text(codes)
                p.wait_for_timeout(800)
                click('.sectionHead button')
                expect(loc('.stats b').first).to_have_text('181')
                click('nav button:first-child')
                p.wait_for_timeout(800)
                print('Corridor, inbound route and return OK',flush=True)
            click('.tabs button:nth-child(2)')
            kinds=loc('select[aria-label="Loại điểm dừng"]')
            for kind,label,n in [('terminal','Bến xe','139'),('metro','Ga metro','14'),('ferry','Bến buýt sông','5'),('other','Điểm khác','2'),('bus','Trạm buýt','5.758')]:
                kinds.select_option(kind)
                expect(loc('.stats b').first).to_have_text(n)
                expect(loc('.row.stop img').first).to_have_attribute('alt',label)
                print('points',kind,n,flush=True)
                if kind in ['terminal','metro']:
                    p.wait_for_timeout(1400)
                    photo('points-'+kind)
                if kind=='terminal':
                    click('.row.stop')
                    expect(loc('.detail label')).to_have_text(label)
                    p.wait_for_timeout(1500)
                    photo('terminal')
                    click('.detail .close')
                    click('nav button:first-child')
                    click('.tabs button:nth-child(2)')
            kinds.select_option('')
            expect(loc('.stats b').nth(1)).to_have_text('5.918')
            click('nav button:first-child')
            p.wait_for_timeout(800)
            click('nav button:has-text("Metro và Buýt")')
            expect(loc('.railStation')).to_have_count(14)
            state('metro')
            assert loc('.stats b').all_text_contents()==['14','103','80']
            assert p.url.endswith('#metro')
            photo('metro')
            click('.railStation')
            expect(loc('h1')).to_have_text('Ga Bến Thành')
            expect(loc('.walkRow')).to_have_count(35)
            click('.walkLimit button:first-child')
            expect(loc('.walkRow')).to_have_count(14)
            click('.walkLimit button:last-child')
            expect(loc('.walkRow')).to_have_count(71)
            click('.walkLimit button:nth-child(2)')
            click('.walkRow')
            expect(loc('.transfer.open .walkRow strong')).to_have_text('57 m')
            photo('metro-center')
            loc('.stationSwitch select').select_option('7008')
            expect(loc('.walkRow')).to_have_count(6)
            photo('metro-station')
            click('.walkRow')
            expect(loc('.transferInfo')).to_be_visible()
            print('walking',loc('.transfer.open').inner_text(),flush=True)
            photo('walk')
            click('.transferTabs button:last-child')
            click('.nearest')
            expect(loc('.transferInfo')).to_be_visible()
            click('.walkCodes button')
            expect(loc('h1')).to_contain_text('Tuyến ')
            click('button[aria-label="Quay lại"]')
            expect(loc('.transferInfo')).to_be_visible()
            for j in (0,1):
                click('.export>button')
                with p.expect_download(timeout=25000) as info: loc('.export .drop button').nth(j).click()
                dl=info.value
                if j==0:
                    with zipfile.ZipFile(dl.path()) as z:
                        assert z.testzip() is None
                        assert 'Đi bộ (m)' in z.read('xl/sharedStrings.xml').decode()
                else:
                    import json
                    features=json.loads(dl.path().read_bytes())['features']
                    assert len([f for f in features if f['geometry']['type']=='LineString'])==6
            loc('.stationSwitch select').select_option('7011')
            expect(loc('.empty')).to_contain_text('Chưa xác định')
            click('[aria-label="Danh sách ga"]')
            search('binh thai')
            expect(loc('h1')).to_have_text('Ga Bình Thái')
            click('.walkRow')
            expect(loc('.transferInfo')).to_contain_text('Cầu bộ hành')
            expect(loc('.transfer.open .walkRow strong')).to_have_text('178 m')
            click('nav button:first-child')
            if 'metro' in sys.argv:
                print('DONE',len(errors),'errors',flush=True)
                assert not errors
                return
            if 'quick' not in sys.argv:
                assert len(set(loc('.badge').evaluate_all('(tags)=>tags.map(t=>t.style.color)')))==40
                click('.sourceBtn');click('[data-color="single"]')
                assert len(set(loc('.badge').evaluate_all('(tags)=>tags.map(t=>t.style.color)')))==1
                click('.sourceBtn');click('[data-color="group"]')
                loc('.row.route').first.hover()
                photo('highlight')
                search('8TC');expect(loc('h1')).to_have_text('Tuyến 08')
                assert loc('.dirs button').count()==3
                assert loc('.stats b').nth(1).inner_text()=='80'
                stats=loc('.stats').inner_text()
                click('.layerBtn')
                align=loc('.layerDrop button:has-text("Bám tim đường")')
                expect(align.locator('i.checked')).to_have_count(1)
                align.click()
                expect(align.locator('i.checked')).to_have_count(0)
                assert loc('.stats').inner_text()==stats
                align.click()
                click('.layerBtn')
                photo('08tc')
                click('.dirs button:first-child')
                assert loc('.stats b').nth(1).inner_text()=='79'
                click('.dirs button:nth-child(2)')
                assert loc('.stats b').nth(1).inner_text()=='67'
                for name in ('MRT1','SWB1'):
                    search(name)
                    expect(loc('h1')).to_have_text('Tuyến '+name)
                    state(name)
                search('61-3');expect(loc('h1')).to_have_text('Tuyến 61-3')
                state('Route');assert '85' in loc('.stats').inner_text()
                click('.dirs button:nth-child(2)');assert '81' in loc('.stats').inner_text()
                photo('route')
                click('.row.stop');expect(loc('.detail')).to_be_visible()
                print('stop',loc('.detail').inner_text()[:90],flush=True)
                if loc('.compare button').count():
                    click('.compare button')
                    expect(loc('.ticketRows')).to_be_visible()
                    click('.compare button')
                    expect(loc('.tags')).to_be_visible()
                click('.detail .close')
                search('tan son nhat');state('ward')
                assert 'Tân Sơn Nhất' in loc('h1').inner_text()
                assert [r.inner_text() for r in loc('.stats b').all()][:3]==['21','18','23']
                photo('ward')
                loc('.select select').select_option('Chỉ đi qua')
                assert loc('.row').count()==3
                click('.tabs button:last-child');click('.row.ticket');expect(loc('.ticketRows')).to_be_visible()
                click('.detail .close')
                click('nav button:nth-child(4)')
                loc('.filterBar input').fill('dien bien phu')
                click('.row.road');state('road')
                assert '9.681,5' in loc('.stats').inner_text()
                photo('road')
                click('.tabs button:nth-child(2)')
                assert loc('.row.stop').count()>1
                click('nav button:nth-child(3)')
                state('ticket');expect(loc('.thead')).to_contain_text('Vé/ngày');photo('tickets')
                click('.row.ticket')
                expect(loc('.compare button').first).to_be_visible()
                click('.compare button')
                expect(loc('.tags')).to_be_visible()
                click('.detail .close')
                click('nav button:nth-child(2)')
                p.wait_for_timeout(1350)
                p.mouse.click(500,496)
                expect(loc('h1')).not_to_have_text('Phường, xã & đặc khu')
                state('map-click')
            click('nav button:first-child')
            p.wait_for_timeout(620)
            for i in ([1] if 'quick' in sys.argv else [1,0,2]):
                click('.areaBtn');loc('.toolbar .tools button').nth(i).click()
                p.wait_for_timeout(180)
                pts=[(277,340),(556,570)] if i==1 else [(355,434),(505,454)] if i==2 else [(300,340),(495,360),(480,520),(300,340)]
                for x,y in pts:
                    p.mouse.move(x,y,steps=6);p.mouse.click(x,y);p.wait_for_timeout(115)
                expect(loc('h1')).to_have_text('Vùng đã chọn')
                state('drawing '+str(i))
                if i==1:
                    photo('region')
                    before=loc('.areaMeta').inner_text()
                    click('.drawTip button')
                    photo('edit')
                    print('edit',loc('.drawTip').inner_text(),flush=True)
                    p.mouse.move(277,340);p.mouse.down();p.mouse.move(302,403,steps=9);p.mouse.up()
                    photo('edit2')
                    click('.drawTip button')
                    p.wait_for_timeout(450)
                    state('edit')
                    print('change',before,loc('.areaMeta').inner_text())
                    assert before!=loc('.areaMeta').inner_text()
                    for j in (0,1):
                        click('.export>button')
                        with p.expect_download(timeout=15000) as info: loc('.export .drop button').nth(j).click()
                        dl=info.value
                        if j==0:
                            with zipfile.ZipFile(dl.path()) as z:
                                assert z.testzip() is None
                                assert 'Lượt vé/ngày' in z.read('xl/sharedStrings.xml').decode()
                                assert not any(key in z.read('xl/sharedStrings.xml').decode() for key in ['eBMS','GoAFC'])
                                print('xlsx',len([n for n in z.namelist() if n.startswith('xl/worksheets/sheet')]),flush=True)
                        else:
                            import json
                            features=json.loads(dl.path().read_bytes())['features']
                            assert any('ve_bq_ngay' in f['properties'] for f in features)
                            print('geojson features',len(features),flush=True)
                click('.drawTip button:last-child')
                p.wait_for_timeout(250)
            click('.layerBtn');click('.layerDrop button:nth-of-type(2)');click('.layerBtn')
            if 'quick' not in sys.argv:
                for w,h in [(1366,768),(1024,768)]:
                    p.set_viewport_size({'width':w,'height':h})
                    click('nav button:first-child');p.wait_for_timeout(480)
                    info=p.evaluate("""() => {const a = document.querySelector('aside');return [document.body.scrollWidth, a.scrollWidth, a.clientWidth,document.querySelector('.rows').clientHeight]}""")
                    print('layout',w,info,flush=True)
                    if w in [390,820,1024,320]:photo('ui'+str(w))
                p.set_viewport_size({'width':1440,'height':900})
                search('con dao');state('island');photo('island')
                assert 'Đặc khu Côn Đảo' in loc('h1').inner_text()
            print('DONE',len(errors),'errors',flush=True)
            assert not errors
        except Exception:
            print('last',loc('body').inner_text()[:650],flush=True)
            p.screenshot(path=out/'failure.png')
            raise
        finally:browser.close()
if __name__=='__main__':test()
