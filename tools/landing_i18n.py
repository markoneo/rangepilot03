#!/usr/bin/env python3
"""
Builds the translated landing pages from landing/index.html (English, the source).

    python3 tools/landing_i18n.py

writes landing/sl/, landing/ro/ and landing/bg/ index.html. Every piece of text is
replaced by its exact English fragment, so a change to the English page that is not
in T below stops the build with the list of fragments that no longer match, or shows
up in the "left in English" check at the end. Run it after every edit of the page.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / 'landing'
LANGS = {
    'sl': {'html': 'sl', 'og': 'sl_SI'},
    'ro': {'html': 'ro', 'og': 'ro_RO'},
    'bg': {'html': 'bg', 'og': 'bg_BG'},
}

# (English fragment as it stands in the page, Slovenian, Romanian, Bulgarian)
T = [
    # nav
    ('>Features</a>', '>Funkcije</a>', '>Funcții</a>', '>Функции</a>'),
    ('>How it works</a>', '>Kako deluje</a>', '>Cum funcționează</a>', '>Как работи</a>'),
    ('>OBD adapters</a>', '>OBD adapterji</a>', '>Adaptoare OBD</a>', '>OBD адаптери</a>'),
    # hero
    ('For electric car drivers</span>', 'Za voznike električnih avtomobilov</span>', 'Pentru șoferii de mașini electrice</span>', 'За шофьори на електромобили</span>'),
    ('<h1>Know your <span class="grad">real</span> EV range.</h1>',
     '<h1>Spoznajte <span class="grad">realni</span> doseg svojega EV.</h1>',
     '<h1>Află autonomia <span class="grad">reală</span> a mașinii tale electrice.</h1>',
     '<h1>Разберете <span class="grad">реалния</span> пробег на вашия електромобил.</h1>'),
    ("Range Pilot learns how your car really drives — your speed, the weather, your battery — and tells you how far you can go and whether you'll make it.",
     'Range Pilot se nauči, kako vaš avto v resnici vozi — vaša hitrost, vreme, vaša baterija — in pove, kako daleč lahko greste in ali boste prišli na cilj.',
     'Range Pilot învață cum merge cu adevărat mașina ta — viteza ta, vremea, bateria ta — și îți spune cât de departe poți ajunge și dacă vei ajunge la destinație.',
     'Range Pilot научава как наистина се движи вашият автомобил — вашата скорост, времето, вашата батерия — и ви казва колко далеч можете да стигнете и дали ще стигнете до целта.'),
    ('<small>Coming soon on</small>', '<small>Kmalu v</small>', '<small>În curând pe</small>', '<small>Очаквайте в</small>'),
    ('<small>Download on the</small>', '<small>Prenesite v</small>', '<small>Descarcă din</small>', '<small>Изтеглете от</small>'),
    ('aria-label="Google Play — coming soon"', 'aria-label="Google Play — kmalu"', 'aria-label="Google Play — în curând"', 'aria-label="Google Play — очаквайте скоро"'),
    ('aria-label="Download Range Pilot on the App Store"', 'aria-label="Prenesite Range Pilot v App Store"', 'aria-label="Descarcă Range Pilot din App Store"', 'aria-label="Изтеглете Range Pilot от App Store"'),
    ('iPhone app: not yet available in EU countries.', 'Aplikacija za iPhone: v državah EU še ni na voljo.', 'Aplicația pentru iPhone: încă nu este disponibilă în țările UE.', 'Приложение за iPhone: все още не е налично в страните от ЕС.'),
    ('No account, no card, no hardware. Works with any electric car when you set the battery % yourself.',
     'Brez računa, brez kartice, brez dodatne opreme. Deluje z vsakim električnim avtom, če % baterije nastavite sami.',
     'Fără cont, fără card, fără echipament. Funcționează cu orice mașină electrică atunci când setezi singur % bateriei.',
     'Без акаунт, без карта, без хардуер. Работи с всеки електромобил, когато сами зададете % на батерията.'),
    ('<b>Reads the battery straight from the car:</b> Forthing S7 and Forthing T5.',
     '<b>Baterijo bere neposredno iz avta:</b> Forthing S7 in Forthing T5.',
     '<b>Citește bateria direct din mașină:</b> Forthing S7 și Forthing T5.',
     '<b>Чете батерията директно от автомобила:</b> Forthing S7 и Forthing T5.'),
    # band
    ('<span>see what each % is worth</span>', '<span>koliko je vreden vsak %</span>', '<span>vezi cât valorează fiecare %</span>', '<span>вижте колко струва всеки %</span>'),
    ('<b>Live</b>', '<b>V živo</b>', '<b>În timp real</b>', '<b>На живо</b>'),
    ('<span>range updates with your speed</span>', '<span>doseg se sproti prilagaja hitrosti</span>', '<span>autonomia se actualizează cu viteza ta</span>', '<span>пробегът се обновява според скоростта</span>'),
    ('<b>Learns</b>', '<b>Se uči</b>', '<b>Învață</b>', '<b>Учи се</b>'),
    ('<span>from every battery correction</span>', '<span>iz vsakega popravka baterije</span>', '<span>din fiecare corecție a bateriei</span>', '<span>от всяка корекция на батерията</span>'),
    ('<b>€/trip</b>', '<b>€/vožnjo</b>', '<b>€/drum</b>', '<b>€/пътуване</b>'),
    ('<span>real cost from your charges</span>', '<span>dejanski strošek iz vaših polnjenj</span>', '<span>costul real din încărcările tale</span>', '<span>реална цена от вашите зареждания</span>'),
    # the problem and the answer
    ('<h2>The range on the dashboard is not the range you get</h2>',
     '<h2>Doseg na armaturi ni doseg, ki ga dejansko dobite</h2>',
     '<h2>Autonomia de pe bord nu este autonomia pe care o obții</h2>',
     '<h2>Пробегът на таблото не е пробегът, който реално получавате</h2>'),
    ('The Forthing S7 and T5 show a range that assumes gentle driving in mild weather. Drive faster or on a cold day, and the real distance can be as much as <b style="color:var(--text)">50% shorter</b>.',
     'Forthing S7 in T5 kažeta doseg, ki predpostavlja mirno vožnjo v blagem vremenu. Pri hitrejši vožnji ali na hladen dan je dejanska razdalja lahko tudi do <b style="color:var(--text)">50 % krajša</b>.',
     'Forthing S7 și T5 afișează o autonomie care presupune un condus liniștit pe vreme blândă. Dacă mergi mai repede sau într-o zi rece, distanța reală poate fi cu până la <b style="color:var(--text)">50% mai mică</b>.',
     'Forthing S7 и T5 показват пробег, който предполага спокойно шофиране при меко време. При по-бързо каране или в студен ден реалното разстояние може да бъде до <b style="color:var(--text)">50% по-късо</b>.'),
    ('>The problem</span>', '>Težava</span>', '>Problema</span>', '>Проблемът</span>'),
    ("<h3>A number you can't plan on</h3>", '<h3>Številka, na katero se ne morete zanesti</h3>', '<h3>Un număr pe care nu te poți baza</h3>', '<h3>Число, на което не можете да разчитате</h3>'),
    ('On the motorway the car uses far more energy than its estimate assumes.',
     'Na avtocesti avto porabi precej več energije, kot predvideva njegova ocena.',
     'Pe autostradă mașina consumă mult mai multă energie decât presupune estimarea ei.',
     'На магистралата автомобилът изразходва много повече енергия, отколкото предполага неговата оценка.'),
    ('In the cold the battery gives less, and heating takes its share.',
     'V mrazu baterija da manj, svoj delež pa vzame še ogrevanje.',
     'Pe frig bateria oferă mai puțin, iar încălzirea își ia partea ei.',
     'В студа батерията дава по-малко, а отоплението взема своя дял.'),
    ('The range on the dashboard falls faster than the kilometres you drive. You find out on the road.',
     'Doseg na armaturi pada hitreje kot prevoženi kilometri. To ugotovite šele na cesti.',
     'Autonomia de pe bord scade mai repede decât kilometrii parcurși. Afli asta abia pe drum.',
     'Пробегът на таблото намалява по-бързо от изминатите километри. Разбирате го едва на пътя.'),
    ('>The answer</span>', '>Rešitev</span>', '>Soluția</span>', '>Решението</span>'),
    ('<h3>Range Pilot shows the distance you will really drive</h3>',
     '<h3>Range Pilot pokaže razdaljo, ki jo boste res prevozili</h3>',
     '<h3>Range Pilot îți arată distanța pe care o vei parcurge cu adevărat</h3>',
     '<h3>Range Pilot показва разстоянието, което наистина ще изминете</h3>'),
    ('Reads the <b>real battery %</b> straight from the car.',
     'Prebere <b>dejanski % baterije</b> neposredno iz avta.',
     'Citește <b>% real al bateriei</b> direct din mașină.',
     'Чете <b>реалния % на батерията</b> директно от автомобила.'),
    ("Learns <b>your consumption</b> at your speed and in today's weather.",
     'Nauči se <b>vaše porabe</b> pri vaši hitrosti in v današnjem vremenu.',
     'Învață <b>consumul tău</b> la viteza ta și pe vremea de azi.',
     'Научава <b>вашия разход</b> при вашата скорост и при днешното време.'),
    ('Tells you how far you can go, and whether you reach your destination with a <b>safe reserve</b>.',
     'Pove, kako daleč lahko greste in ali pridete na cilj z <b>varno rezervo</b>.',
     'Îți spune cât de departe poți ajunge și dacă ajungi la destinație cu o <b>rezervă sigură</b>.',
     'Казва ви колко далеч можете да стигнете и дали ще стигнете до целта с <b>безопасен резерв</b>.'),
    # features
    ('<h2>Everything you need between two charges</h2>', '<h2>Vse, kar potrebujete med dvema polnjenjema</h2>', '<h2>Tot ce ai nevoie între două încărcări</h2>', '<h2>Всичко необходимо между две зареждания</h2>'),
    ("Range Pilot sits next to your car's own estimate and gives you the number you can actually trust.",
     'Range Pilot deluje ob oceni vašega avta in vam da številko, ki ji lahko res zaupate.',
     'Range Pilot stă alături de estimarea mașinii tale și îți dă numărul în care poți avea cu adevărat încredere.',
     'Range Pilot стои до собствената оценка на автомобила и ви дава числото, на което наистина можете да се доверите.'),
    ('<h3>Learns your real consumption</h3>', '<h3>Nauči se vaše dejanske porabe</h3>', '<h3>Învață consumul tău real</h3>', '<h3>Научава реалния ви разход</h3>'),
    ('Correct the battery % when your car shows a different number — the app learns and gets more accurate every drive.',
     'Popravite % baterije, ko avto pokaže drugo številko — aplikacija se uči in je z vsako vožnjo natančnejša.',
     'Corectează % bateriei când mașina arată alt număr — aplicația învață și devine mai precisă cu fiecare drum.',
     'Коригирайте % на батерията, когато автомобилът покаже друго число — приложението се учи и става по-точно с всяко пътуване.'),
    ('<h3>Reacts to your speed</h3>', '<h3>Odziva se na vašo hitrost</h3>', '<h3>Reacționează la viteza ta</h3>', '<h3>Реагира на скоростта ви</h3>'),
    ('Motorway at 130 km/h costs much more than 90. Range and consumption update live as you drive.',
     'Avtocesta pri 130 km/h stane precej več kot pri 90. Doseg in poraba se med vožnjo sproti posodabljata.',
     'Autostrada la 130 km/h costă mult mai mult decât la 90. Autonomia și consumul se actualizează în timp real în timpul mersului.',
     'Магистрала със 130 км/ч струва много повече, отколкото с 90. Пробегът и разходът се обновяват на живо, докато карате.'),
    ('<h3>Can I make it?</h3>', '<h3>Ali pridem do cilja?</h3>', '<h3>Ajung la destinație?</h3>', '<h3>Ще стигна ли?</h3>'),
    ("Enter a destination and see the battery % you'll arrive with — including hills along the route.",
     'Vnesite cilj in poglejte, s koliko % baterije boste prispeli — vključno z vzponi na poti.',
     'Introdu o destinație și vezi cu ce % de baterie vei ajunge — inclusiv dealurile de pe traseu.',
     'Въведете дестинация и вижте с какъв % батерия ще пристигнете — включително изкачванията по маршрута.'),
    ('<h3>Weather aware</h3>', '<h3>Upošteva vreme</h3>', '<h3>Ține cont de vreme</h3>', '<h3>Съобразява се с времето</h3>'),
    ('Below 10 °C an EV uses 20–30% more. Range Pilot tells you and keeps season-specific consumption for city, mixed and highway.',
     'Pod 10 °C električni avto porabi 20–30 % več. Range Pilot vas na to opozori in hrani porabo po letnih časih za mesto, mešano vožnjo in avtocesto.',
     'Sub 10 °C o mașină electrică consumă cu 20–30% mai mult. Range Pilot te anunță și păstrează consumul pe sezoane pentru oraș, mixt și autostradă.',
     'Под 10 °C електромобилът изразходва 20–30% повече. Range Pilot ви предупреждава и пази сезонен разход за град, смесено и магистрала.'),
    ('<h3>Tunnels & lost GPS</h3>', '<h3>Predori in izgubljen GPS</h3>', '<h3>Tuneluri și GPS pierdut</h3>', '<h3>Тунели и изгубен GPS</h3>'),
    ('When the signal drops in a tunnel, the distance is recovered from your position when GPS returns — no lost kilometres.',
     'Ko signal v predoru izgine, se razdalja ob vrnitvi GPS izračuna iz vašega položaja — brez izgubljenih kilometrov.',
     'Când semnalul dispare într-un tunel, distanța este recuperată din poziția ta când GPS-ul revine — fără kilometri pierduți.',
     'Когато сигналът изчезне в тунел, разстоянието се възстановява от позицията ви при връщане на GPS — без изгубени километри.'),
    ('<h3>Charging costs & stats</h3>', '<h3>Stroški polnjenja in statistika</h3>', '<h3>Costuri de încărcare și statistici</h3>', '<h3>Разходи за зареждане и статистика</h3>'),
    ('Log your charges and every trip shows what it really cost. Weekly and monthly statistics show where your energy goes.',
     'Beležite polnjenja in vsaka vožnja pokaže, koliko je v resnici stala. Tedenska in mesečna statistika pokaže, kam gre vaša energija.',
     'Notează încărcările și fiecare drum arată cât a costat cu adevărat. Statisticile săptămânale și lunare arată unde se duce energia ta.',
     'Записвайте зарежданията си и всяко пътуване показва колко е струвало реално. Седмичната и месечната статистика показват къде отива енергията ви.'),
    # how it works
    ('<h2>How it works</h2>', '<h2>Kako deluje</h2>', '<h2>Cum funcționează</h2>', '<h2>Как работи</h2>'),
    ('<h3>Add your car</h3>', '<h3>Dodajte svoj avto</h3>', '<h3>Adaugă mașina ta</h3>', '<h3>Добавете автомобила си</h3>'),
    ("Name and battery size — that's all it needs.", 'Ime in velikost baterije — več ne potrebuje.', 'Numele și capacitatea bateriei — de atât are nevoie.', 'Име и капацитет на батерията — това е всичко необходимо.'),
    ('<h3>Start a drive</h3>', '<h3>Začnite vožnjo</h3>', '<h3>Pornește un drum</h3>', '<h3>Започнете пътуване</h3>'),
    ('Set your battery %, tap Start. Range, consumption and 10% = km update live.',
     'Nastavite % baterije in tapnite Start. Doseg, poraba in 10 % = km se posodabljajo sproti.',
     'Setează % bateriei și apasă Start. Autonomia, consumul și 10% = km se actualizează în timp real.',
     'Задайте % на батерията и натиснете Start. Пробегът, разходът и 10% = км се обновяват на живо.'),
    ('<h3>Correct now and then</h3>', '<h3>Občasno popravite</h3>', '<h3>Corectează din când în când</h3>', '<h3>Коригирайте от време на време</h3>'),
    ("When your car's % differs, adjust it. Range Pilot learns and gets sharper every trip.",
     'Ko se % v avtu razlikuje, ga popravite. Range Pilot se uči in je z vsako vožnjo natančnejši.',
     'Când % din mașină diferă, ajustează-l. Range Pilot învață și devine mai precis cu fiecare drum.',
     'Когато % в автомобила се различава, коригирайте го. Range Pilot се учи и става по-точен с всяко пътуване.'),
    # cars and adapters
    ('<h2>Live battery % straight from your car</h2>', '<h2>% baterije v živo neposredno iz avta</h2>', '<h2>% bateriei în timp real, direct din mașină</h2>', '<h2>% на батерията на живо директно от автомобила</h2>'),
    ('Plug a Bluetooth OBD adapter into the car and Range Pilot reads the real battery % by itself. No more correcting by hand. This works on two cars today.',
     'Priključite Bluetooth OBD adapter v avto in Range Pilot sam prebere dejanski % baterije. Brez ročnega popravljanja. Danes to deluje na dveh avtomobilih.',
     'Conectează un adaptor OBD Bluetooth la mașină și Range Pilot citește singur % real al bateriei. Fără corecții manuale. Astăzi funcționează pe două mașini.',
     'Включете Bluetooth OBD адаптер в автомобила и Range Pilot сам чете реалния % на батерията. Без ръчни корекции. Днес това работи на два автомобила.'),
    ('>Supported</span>', '>Podprto</span>', '>Compatibil</span>', '>Поддържа се</span>'),
    ('<b>Battery %</b> live, also on the car screen', '<b>% baterije</b> v živo, tudi na zaslonu avta', '<b>% bateriei</b> în timp real, și pe ecranul mașinii', '<b>% на батерията</b> на живо, също и на екрана на автомобила'),
    ('<b>Battery temperature</b> with cold and hot warnings', '<b>Temperatura baterije</b> z opozorili za mraz in vročino', '<b>Temperatura bateriei</b> cu avertizări de frig și căldură', '<b>Температура на батерията</b> с предупреждения за студ и топлина'),
    ('<b>Cell balance</b> and battery check in Diagnostics', '<b>Uravnoteženost celic</b> in pregled baterije v Diagnostiki', '<b>Echilibrul celulelor</b> și verificarea bateriei în Diagnostic', '<b>Баланс на клетките</b> и проверка на батерията в Диагностика'),
    ('<b>Consumption</b> now and average, from the car', '<b>Poraba</b> trenutna in povprečna, iz avta', '<b>Consum</b> instantaneu și mediu, din mașină', '<b>Разход</b> моментен и среден, от автомобила'),
    ('>New · in testing</span>', '>Novo · v testiranju</span>', '>Nou · în testare</span>', '>Ново · в тестване</span>'),
    ('Battery temperature and cell balance: coming next', 'Temperatura baterije in uravnoteženost celic: kmalu', 'Temperatura bateriei și echilibrul celulelor: în curând', 'Температура на батерията и баланс на клетките: очаквайте скоро'),
    ('>No live reading</span>', '>Brez branja v živo</span>', '>Fără citire în timp real</span>', '>Без четене на живо</span>'),
    ('<h3>Other electric cars</h3>', '<h3>Drugi električni avtomobili</h3>', '<h3>Alte mașini electrice</h3>', '<h3>Други електромобили</h3>'),
    ('The app <b>cannot read the battery</b> from other cars.', 'Aplikacija iz drugih avtov <b>baterije ne more brati</b>.', 'Aplicația <b>nu poate citi bateria</b> din alte mașini.', 'Приложението <b>не може да чете батерията</b> от други автомобили.'),
    ('Everything else works: you set the battery % yourself and the app does the rest.',
     'Vse ostalo deluje: % baterije nastavite sami, aplikacija poskrbi za ostalo.',
     'Restul funcționează: setezi singur % bateriei, iar aplicația face restul.',
     'Всичко останало работи: сами задавате % на батерията, а приложението прави останалото.'),
    ('>Which adapter to buy</h3>', '>Kateri adapter kupiti</h3>', '>Ce adaptor să cumperi</h3>', '>Кой адаптер да купите</h3>'),
    ('<h3>Most Bluetooth adapters</h3>', '<h3>Večina Bluetooth adapterjev</h3>', '<h3>Majoritatea adaptoarelor Bluetooth</h3>', '<h3>Повечето Bluetooth адаптери</h3>'),
    ('<b>Bluetooth LE (4.0 or newer)</b> adapters: pick it in the app and go.',
     'Adapterji <b>Bluetooth LE (4.0 ali novejši)</b>: izberite ga v aplikaciji in to je vse.',
     'Adaptoare <b>Bluetooth LE (4.0 sau mai nou)</b>: alege-l în aplicație și gata.',
     'Адаптери <b>Bluetooth LE (4.0 или по-нов)</b>: изберете го в приложението и готово.'),
    ("<b>Bluetooth 3.0</b> adapters: pair it once in the phone's Bluetooth settings, then pick it in the app.",
     'Adapterji <b>Bluetooth 3.0</b>: enkrat ga seznanite v nastavitvah Bluetooth na telefonu, nato ga izberite v aplikaciji.',
     'Adaptoare <b>Bluetooth 3.0</b>: asociază-l o dată în setările Bluetooth ale telefonului, apoi alege-l în aplicație.',
     'Адаптери <b>Bluetooth 3.0</b>: сдвоете го веднъж в Bluetooth настройките на телефона, след това го изберете в приложението.'),
    ('<h3>Bluetooth LE only</h3>', '<h3>Samo Bluetooth LE</h3>', '<h3>Doar Bluetooth LE</h3>', '<h3>Само Bluetooth LE</h3>'),
    ('<b>Bluetooth LE (4.0 or newer)</b> adapters work.', 'Adapterji <b>Bluetooth LE (4.0 ali novejši)</b> delujejo.', 'Adaptoarele <b>Bluetooth LE (4.0 sau mai nou)</b> funcționează.', 'Адаптерите <b>Bluetooth LE (4.0 или по-нов)</b> работят.'),
    ('<b>Bluetooth 3.0</b> adapters do not work on iPhone. Apple does not allow them.',
     'Adapterji <b>Bluetooth 3.0</b> na iPhonu ne delujejo. Apple jih ne dovoli.',
     'Adaptoarele <b>Bluetooth 3.0</b> nu funcționează pe iPhone. Apple nu le permite.',
     'Адаптерите <b>Bluetooth 3.0</b> не работят на iPhone. Apple не ги позволява.'),
    ('>Our pick</span>', '>Naš izbor</span>', '>Alegerea noastră</span>', '>Нашият избор</span>'),
    ('The adapter we use ourselves. One adapter for both phones, so it keeps working if you switch.',
     'Adapter, ki ga uporabljamo sami. En adapter za oba telefona, zato deluje tudi, če telefon zamenjate.',
     'Adaptorul pe care îl folosim și noi. Un singur adaptor pentru ambele telefoane, așa că funcționează în continuare dacă schimbi telefonul.',
     'Адаптерът, който използваме самите ние. Един адаптер за двата телефона, така че продължава да работи, ако смените телефона.'),
    ('<span>Works on Android</span>', '<span>Deluje na Androidu</span>', '<span>Funcționează pe Android</span>', '<span>Работи на Android</span>'),
    ('<span>Works on iPhone</span>', '<span>Deluje na iPhonu</span>', '<span>Funcționează pe iPhone</span>', '<span>Работи на iPhone</span>'),
    ('Check the box says <b style="color:var(--text)">Bluetooth 4.0</b> or <b style="color:var(--text)">BLE</b>. The same adapter is also sold as "BT 3.0", which works on Android only.',
     'Preverite, da na škatli piše <b style="color:var(--text)">Bluetooth 4.0</b> ali <b style="color:var(--text)">BLE</b>. Isti adapter se prodaja tudi kot "BT 3.0", ki deluje samo na Androidu.',
     'Verifică să scrie pe cutie <b style="color:var(--text)">Bluetooth 4.0</b> sau <b style="color:var(--text)">BLE</b>. Același adaptor se vinde și ca "BT 3.0", care funcționează doar pe Android.',
     'Проверете на кутията да пише <b style="color:var(--text)">Bluetooth 4.0</b> или <b style="color:var(--text)">BLE</b>. Същият адаптер се продава и като "BT 3.0", който работи само на Android.'),
    ('Live reading is confirmed on the Forthing S7 and new on the Forthing T5. Other cars are not supported: each maker keeps the battery % in a different place, and we add a car only after reading it on the real vehicle. Without an adapter the app works as before: you set the battery % yourself.',
     'Branje v živo je potrjeno na Forthing S7 in novo na Forthing T5. Drugi avtomobili niso podprti: vsak proizvajalec hrani % baterije na drugem mestu, avto pa dodamo šele, ko ga preberemo na pravem vozilu. Brez adapterja aplikacija deluje kot prej: % baterije nastavite sami.',
     'Citirea în timp real este confirmată pe Forthing S7 și nouă pe Forthing T5. Alte mașini nu sunt compatibile: fiecare producător păstrează % bateriei în alt loc, iar noi adăugăm o mașină doar după ce o citim pe vehiculul real. Fără adaptor aplicația funcționează ca înainte: setezi singur % bateriei.',
     'Четенето на живо е потвърдено за Forthing S7 и е ново за Forthing T5. Други автомобили не се поддържат: всеки производител пази % на батерията на различно място и добавяме автомобил едва след като го прочетем на реално превозно средство. Без адаптер приложението работи както преди: сами задавате % на батерията.'),
    # closing box
    ('<h2>Drive with the number you can trust.</h2>', '<h2>Vozite s številko, ki ji lahko zaupate.</h2>', '<h2>Condu cu numărul în care poți avea încredere.</h2>', '<h2>Карайте с числото, на което можете да се доверите.</h2>'),
    ('The iPhone app is on the App Store; the Android app is coming soon.',
     'Aplikacija za iPhone je v App Store; aplikacija za Android prihaja kmalu.',
     'Aplicația pentru iPhone este în App Store; aplicația pentru Android vine în curând.',
     'Приложението за iPhone е в App Store; приложението за Android идва скоро.'),
    # footer
    ('<h4>Contact</h4>', '<h4>Kontakt</h4>', '<h4>Contact</h4>', '<h4>Контакт</h4>'),
    ('<h4>Legal</h4>', '<h4>Pravno</h4>', '<h4>Legal</h4>', '<h4>Правна информация</h4>'),
    ('>Privacy policy</a>', '>Pravilnik o zasebnosti (EN)</a>', '>Politica de confidențialitate (EN)</a>', '>Политика за поверителност (EN)</a>'),
    ('>Delete your data</a>', '>Izbris vaših podatkov (EN)</a>', '>Șterge datele tale (EN)</a>', '>Изтриване на вашите данни (EN)</a>'),
    ("Range Pilot estimates are guidance only — always check your car's own display.",
     'Ocene Range Pilota so zgolj informativne — vedno preverite prikaz v svojem avtu.',
     'Estimările Range Pilot sunt doar orientative — verifică întotdeauna afișajul mașinii tale.',
     'Оценките на Range Pilot са само ориентировъчни — винаги проверявайте дисплея на автомобила си.'),
    ('alt="Range Pilot logo"', 'alt="Logotip Range Pilot"', 'alt="Logo Range Pilot"', 'alt="Лого на Range Pilot"'),
]

HEAD = {
    'title': ('Range Pilot — spoznajte realni doseg svojega EV', 'Range Pilot — află autonomia reală a mașinii tale electrice', 'Range Pilot — разберете реалния пробег на вашия електромобил'),
    'description': (
        'Range Pilot pokaže, kako daleč bo vaš električni avto v resnici prišel. Nauči se vaše dejanske porabe, upošteva hitrost in mraz ter pove, ali pridete na cilj. Baterijo bere neposredno iz Forthing S7 in T5.',
        'Range Pilot îți arată cât de departe va ajunge cu adevărat mașina ta electrică. Învață consumul tău real, ține cont de viteză și frig și îți spune dacă ajungi la destinație. Citește bateria direct din Forthing S7 și T5.',
        'Range Pilot показва колко далеч наистина ще стигне вашият електромобил. Научава реалния ви разход, отчита скоростта и студа и ви казва дали ще стигнете. Чете батерията директно от Forthing S7 и T5.'),
    'short': (
        'Nauči se vašega avta, hitrosti in vremena — in pove, ali pridete na cilj.',
        'Învață mașina ta, viteza și vremea — și îți spune dacă ajungi la destinație.',
        'Научава вашия автомобил, скоростта и времето — и ви казва дали ще стигнете.'),
}


def build():
    src = (ROOT / 'index.html').read_text(encoding='utf-8')
    missing = [en for en, *_ in T if en not in src]
    if missing:
        print('These English fragments are no longer in landing/index.html:')
        for m in missing:
            print('  ', m[:110])
        sys.exit(1)
    for i, code in enumerate(LANGS):
        out = src
        for en, *tr in T:
            out = out.replace(en, tr[i])
        url = f'https://rangepilot.net/{code}/'
        out = out.replace('<html lang="en">', f'<html lang="{LANGS[code]["html"]}">')
        out = re.sub(r'<title>.*?</title>', f'<title>{HEAD["title"][i]}</title>', out, count=1, flags=re.S)
        out = re.sub(r'(<meta name="description" content=")[^"]*', lambda m: m.group(1) + HEAD['description'][i], out, count=1)
        out = re.sub(r'(<meta property="og:title" content=")[^"]*', lambda m: m.group(1) + HEAD['title'][i], out, count=1)
        out = re.sub(r'(<meta name="twitter:title" content=")[^"]*', lambda m: m.group(1) + HEAD['title'][i], out, count=1)
        out = re.sub(r'(<meta property="og:description" content=")[^"]*', lambda m: m.group(1) + HEAD['short'][i], out, count=1)
        out = re.sub(r'(<meta name="twitter:description" content=")[^"]*', lambda m: m.group(1) + HEAD['short'][i], out, count=1)
        out = out.replace('<link rel="canonical" href="https://rangepilot.net/">', f'<link rel="canonical" href="{url}">')
        out = out.replace('<meta property="og:url" content="https://rangepilot.net/">', f'<meta property="og:url" content="{url}">')
        out = out.replace('<meta property="og:locale" content="en_US">', f'<meta property="og:locale" content="{LANGS[code]["og"]}">')
        # the language switch: this page's language is the marked one
        out = out.replace('<a class="on" href="/">EN</a>', '<a href="/">EN</a>')
        out = out.replace(f'<a href="/{code}/">{code.upper()}</a>', f'<a class="on" href="/{code}/">{code.upper()}</a>')
        # the brand link goes to this page's top, as on the English page
        (ROOT / code).mkdir(exist_ok=True)
        (ROOT / code / 'index.html').write_text(out, encoding='utf-8')
        # what is still English in the visible text
        body = out[out.index('<nav'):]
        body = re.sub(r'<svg.*?</svg>|<script.*?</script>', '', body, flags=re.S)
        left = sorted({t.strip() for t in re.split(r'<[^>]+>', body) if re.search(r'\b(the|your|and|with|from|is|you)\b', t)})
        print(f'{code}: written, {len(left)} piece(s) of text left in English')
        for t in left:
            print('   ', t[:100])


if __name__ == '__main__':
    build()
