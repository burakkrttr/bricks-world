/* Bricks World, version 6: every text of the game in English and Turkish, in one place.
   BF.i18n.t(key, vars)   the text for the current language; vars fill {name}; {n|poss} {n|abl} {n|loc} {n|dat} {n|acc} add a Turkish suffix after a number
   BF.i18n.tn(key, n, v)  key + '.one' when n is 1, else key + '.other' (both dictionaries have both forms)
   BF.i18n.d(obj, field)  a text field of game data (core.js): obj.tr[field] in Turkish when there is one, else obj[field]
   BF.i18n.setLang('tr'|'en'), lang(), onChange(fn), offChange(fn), browserLang(), lower(s), upper(s), display()
   English strings are exactly the texts the game showed before version 6. */
var BF = (typeof window !== 'undefined') ? (window.BF = window.BF || {}) : {};
(function () {
  'use strict';
  var EN = {
    // ---- home screen (the city)
    'home.tag': 'Your city',
    'home.how': 'How to play',
    'home.lead': 'Pick a set and build it from its booklet. Every brick you place stands here, in your city.',
    'home.cityAria': 'Your city',
    'home.cityPicAria': 'Your city seen from above',
    'home.walk': 'Walk in the city',
    'home.plotsAria': 'Sets and plots',
    'home.emptyPlot': 'Empty plot',
    'home.open': 'Open the {name}',
    'home.bricks': '{n} bricks',
    'home.out': '{n} of {total} bricks out of the box',
    'home.finished': 'Finished',
    'home.build': 'Build',
    'home.keep': 'Keep building',
    'home.noFiles': 'The game files did not load. Please reload the page.',
    // ---- shared
    'sound': 'Sound',
    'sound.toggle': 'Sound on or off',
    'sound.on': 'Sound is on (click to turn it off)',
    'sound.off': 'Sound is off (click to turn it on)',
    'lang': 'Language',
    'close': 'Close',
    'closeEsc': 'Close (Esc)',
    'cancel': 'Cancel',
    'pct': '{n}%',
    // ---- top bar of the building screen
    'top.city': 'City',
    'top.cityTitle': 'Back to your city',
    'top.progTitle': 'Bricks out of the box',
    'top.prog': '{n} of {total}',
    'top.walk': 'Walk inside',
    'top.walkTitle': 'Walk around your building as a small brick figure',
    'top.menu': 'Menu',
    // ---- menu
    'menu.how': 'How to play',
    'menu.howSub': 'The goal and the controls',
    'menu.gfx': 'Graphics',
    'menu.auto': 'Auto',
    'menu.low': 'Low',
    'menu.high': 'High',
    'menu.save': 'Save to file',
    'menu.saveSub': 'Download all your progress as one file',
    'menu.load': 'Load from file',
    'menu.loadSub': 'Bring back progress from a saved file',
    'menu.copy': 'Copy save code',
    'menu.copySub': 'Copy your progress as text, to paste elsewhere',
    'menu.paste': 'Paste save code',
    'menu.pasteSub': 'Bring back progress from copied text',
    'menu.undoLoad': 'Undo the last load',
    'menu.undoLoadSub': 'Go back to the progress you had before loading',
    'menu.reset': 'Start over',
    'menu.resetSub': 'Take all bricks off and begin at step 1',
    'menu.resetArmed': 'Click again to start over',
    'menu.resetArmedSub': 'All bricks of this set come off (Ctrl+Z brings them back)',
    'note.restarted': 'Started over. Step 1 is waiting for you.',
    // ---- booklet
    'book.aria': 'Instruction booklet',
    'book.chapters': 'Chapters',
    'book.chaptersTitle': 'All chapters of the booklet',
    'book.prev': 'Previous page',
    'book.prevTitle': 'Previous page (Page Up)',
    'book.next': 'Next page',
    'book.nextTitle': 'Next page (Page Down)',
    'book.page': 'Page {p} of {n}',
    'book.step': 'Step {s} of {n}',
    'book.rowTitle': 'Step {n}: {title}',
    'book.partTitle': '{name} (click: show it in the box)',
    'book.picTitle': 'See it large and zoom in',
    'book.picAlt': 'The castle after step {n}',
    'book.turned': 'The castle is turned',
    'book.chapter': 'Chapter {n}',
    'book.stepOne': 'step {n}',
    'book.steps': 'steps {a}–{b}',
    'book.pageOne': 'page {n}',
    'book.pages': 'pages {a}–{b}',
    // ---- finish card
    'fin.title': 'Your building is finished!',
    'fin.perfect': 'Perfect! Your {name} is finished.',
    'fin.done': 'Your {name} is finished!',
    'fin.match': 'It matches the booklet:',
    'fin.walk': 'Walk inside',
    'fin.right': '✓ {n} of {total} bricks exactly as in the booklet',
    'fin.right0': '✓ {n} of {total} bricks exactly as in the booklet',
    'fin.colour.one': '{n} brick in another colour',
    'fin.colour.other': '{n} bricks in another colour',
    'fin.moved.one': '{n} brick is in a different place or turned differently',
    'fin.moved.other': '{n} bricks are in a different place or turned differently',
    'fin.absent.one': '{n} brick from the booklet not placed',
    'fin.absent.other': '{n} bricks from the booklet not placed',
    'fin.spare.one': '{n} brick not in the booklet',
    'fin.spare.other': '{n} bricks not in the booklet',
    'fin.step': 'Step {n}',
    'fin.stepTitle': 'Open step {n} in the booklet',
    'fin.more': 'and {n} more',
    // ---- the build view
    'view.aria': '3D building area. Click where the brick in your hand should go.',
    'view.undo': 'Undo',
    'view.undoTitle': 'Undo (Ctrl+Z)',
    'view.redo': 'Redo',
    'view.redoTitle': 'Redo (Ctrl+Y)',
    'view.remove': 'Remove',
    'view.removeTitle': 'Take bricks off: click a brick to remove it (E). Right-click also removes.',
    'view.compare': 'Compare with the guide',
    'view.compareTitle': 'Mark bricks that differ from the guide, and show the ones still missing',
    'view.views': 'View',
    'view.3d': '3D',
    'view.top': 'Top',
    'view.front': 'Front',
    'view.side': 'Side',
    'view.showStep': 'Show step',
    'view.showStepTitle': 'Turn the view to where this step is built',
    'view.help': 'Drag to turn · wheel to zoom · right-click removes · arrow keys slide the brick',
    'view.slide': 'Slide the brick you just placed',
    'view.slideU': 'Away', 'view.slideUTitle': 'Slide it one stud away',
    'view.slideL': 'Left', 'view.slideLTitle': 'Slide it one stud left',
    'view.slideR': 'Right', 'view.slideRTitle': 'Slide it one stud right',
    'view.slideD': 'Nearer', 'view.slideDTitle': 'Slide it one stud nearer',
    'lb.hint': 'Drag to turn · wheel to zoom · right-drag to move',
    'lb.out': 'Zoom out',
    'lb.in': 'Zoom in',
    'nogl.title': '3D is not available',
    'nogl.text': 'This browser could not start 3D graphics (WebGL). Try another browser, or turn on hardware acceleration in its settings.',
    // ---- labels over the 3D view and the status line
    'lbl.take': 'Take another: {name}',
    'lbl.remove': 'Remove: {name}',
    'lbl.left': '{n}x left in the box',
    'lbl.turnIt': 'Turn it (R)',
    'lbl.needs': 'Needs: {name}',
    'lbl.inWay': 'Another brick is in the way',
    'lbl.noFit': 'Your {name} does not fit here',
    'lbl.youHave': 'You have {art}{name} (it can still go here)',
    'lbl.inColour': 'In {colour} (you have {mine})',
    'lbl.noRoom': 'No room here',
    'diff.needs': 'This spot needs this brick ({name}).',
    'diff.turned': 'Right brick, turned the other way. Turn it (R).',
    'diff.off': 'Right brick, but it sits off its outline.',
    'diff.colour': 'Other colour: the booklet shows {colour}.',
    'note.noRoom': 'No room there.',
    'note.takeFirst': 'Take a brick from the box first.',
    'note.outlineBlocked': 'Another brick is in the way on this outline. Remove it first.',
    'note.notInBox': 'That brick is not in this box.',
    'note.noneLeft.one': 'The only one is placed. If one is in the wrong spot, press Compare.',
    'note.noneLeft.other': 'All {n} are placed. If one is in the wrong spot, press Compare.',
    'note.sameAllWays': 'This piece looks the same every way round.',
    'note.noFlip': 'This piece cannot be turned upside down.',
    'note.alt': 'Hold Alt and click a placed brick to take another of it from the box.',
    'note.walkNotReady': 'Walking is not ready yet. Try again in a moment.',
    'note.walkFailed': 'Walking could not start this time.',
    'cmp.differ.one': '{n} brick differs (amber)',
    'cmp.differ.other': '{n} bricks differ (amber)',
    'cmp.none': 'No bricks differ',
    'cmp.missing': '{n} still missing',
    // ---- the brick box and the hand
    'box.aria': 'Brick box',
    'box.navAria': 'Parts of the box',
    'box.boxAria': 'Bricks in the box',
    'box.other': 'Other',
    'box.navTitle': 'Show the {group} in the box',
    'box.tileAria': '{name}, {n} left',
    'hand.turn': 'Turn',
    'hand.turnTitle': 'Turn the brick in your hand (R)',
    'hand.flip': 'Flip',
    'hand.flipTitle': 'Turn it upside down (F)',
    'hand.help': 'Help me find it',
    'hand.helpTitle': 'When on, the bricks the current step needs glow softly in the box',
    'hand.take': 'Take a brick from the box',
    'hand.nothing': 'Nothing in hand',
    'hand.in': 'In hand: {name}',
    'hand.title': '{name} ({n} left in the box)',
    'hand.aria': 'In hand: {name}, {n} left',
    // ---- piece names: "2x4 brick", "2x4 light stone brick", "1x1 round column (2 bricks tall)"
    'piece.name': '{size} {kind}',
    'piece.nameC': '{size} {colour} {kind}',
    'piece.h': ' ({h})',
    'piece.tallB.one': '{n} brick tall',
    'piece.tallB.other': '{n} bricks tall',
    'piece.tallP.one': '{n} plate tall',
    'piece.tallP.other': '{n} plates tall',
    // ---- the start card and "How to play"
    'start.lead': 'Build sets of buildings from bricks, step by step, with a picture booklet. Each set then stands in your city, and you can walk around inside it.',
    'start.s1': '1. Look at the booklet',
    'start.s1t': 'Each step shows the bricks it needs and the castle after it.',
    'start.s2': '2. Find the brick in the box',
    'start.s2t': 'The box holds exactly the bricks this castle needs.',
    'start.s3': '3. Put it in place',
    'start.s3t': 'Click (or tap) where the booklet picture shows it. Your set grows in your city.',
    'start.k1': '<b>Booklet:</b> the arrows (or <kbd>Page Up</kbd> / <kbd>Page Down</kbd>) turn the pages; click a step to work on it. "Chapters" opens the list of chapters. Click a castle picture to see it large.',
    'start.k2': '<b>Building:</b> drag to turn the view, wheel or pinch to zoom, middle-drag or two fingers to slide. <kbd>R</kbd> turns the brick in your hand, <kbd>F</kbd> flips it, the arrow keys slide it one stud (on a touch screen, small arrows slide the brick you just placed), <kbd>E</kbd> removes bricks (right-click also removes), <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes. Hold <kbd>Alt</kbd> and click a brick to take another of the same from the box.',
    'start.k3': '<b>Wrong brick?</b> That is allowed. "Compare with the guide" shows what differs.',
    'start.k4': '<b>Your city:</b> "City" at the top left goes back to all your sets. "Walk in the city" and "Walk inside" let you walk among your buildings.',
    'start.start': 'Start building',
    'start.build': 'Build the {name}',
    'start.back': 'Back to building',
    'start.look': 'Just look around the city',
    // ---- backup dialogs
    'bk.counts': '{n} of {total} bricks',
    'bk.counts0': '{n} of {total} bricks',
    'bk.loadFail': 'Could not load',
    'bk.loadFailText': 'This browser did not let the game store the progress.',
    'bk.notSave': 'This is not a Bricks World save',
    'bk.notSaveFile': 'The file could not be read as saved progress. Nothing was changed.',
    'bk.notSaveText': 'The text could not be read as saved progress. Nothing was changed.',
    'bk.savedOn': 'Saved on {date} at {time}.',
    'bk.inSave': 'In this save',
    'bk.haveNow': 'You have now',
    'bk.wouldGet': 'You would get back',
    'bk.replaces': 'Loading replaces what you have now. You can go back once with “Undo the last load” in the menu.',
    'bk.loadQ': 'Load this progress?',
    'bk.loadIt': 'Load it',
    'bk.saving': 'Your browser is saving the file “{name}”. Keep it somewhere safe; “Load from file” brings it back, on this or another computer.',
    'bk.noDownload': 'This browser did not allow the download. Use “Copy save code” instead.',
    'bk.blocked': 'If no file appears, downloads are blocked here: use “Copy save code” instead.',
    'bk.savedTitle': 'Progress saved to a file',
    'bk.saveFail': 'Could not save a file',
    'bk.codeAria': 'Save code',
    'bk.copying': 'Copying…',
    'bk.yourCode': 'Your save code',
    'bk.keepIt': 'Paste it into a note or a message to keep it. “Paste save code” brings it back.',
    'bk.copyAgain': 'Copy again',
    'bk.copied': 'Copied. The code is {n} KB of text.',
    'bk.copyFail': 'Could not copy by itself: select the text below and copy it (Ctrl+C).',
    'bk.pastePh': 'Paste your save code here',
    'bk.pasteTitle': 'Paste your save code',
    'bk.readIt': 'Read it',
    'bk.undoQ': 'Go back to before the last load?',
    'bk.goBack': 'Go back',
    // ---- walk mode
    'walk.backBuild': 'Back to building',
    'walk.back': 'Back',
    'walk.night': 'Night',
    'walk.day': 'Day',
    'walk.makeNight': 'Make it night',
    'walk.makeDay': 'Make it day',
    'walk.first': 'First person',
    'walk.third': 'Third person',
    'walk.first1': '1st person',
    'walk.third3': '3rd person',
    'walk.capture': 'Capture mouse',
    'walk.release': 'Release mouse',
    'walk.captureTitle': 'Turn by moving the mouse without holding a button. Esc gives the mouse back.',
    'walk.locked': 'Mouse captured: move it to look around. Click or press Esc to get it back.',
    'walk.read': 'Read the board',
    'walk.move': 'Move',
    'walk.jump': 'Jump',
    'walk.view': 'View',
    'walk.k.stick': 'Left stick', 'walk.k.drag': 'Drag', 'walk.k.space': 'Space', 'walk.k.jumpBtn': 'Jump', 'walk.k.viewBtn': 'View',
    'walk.h.walk': 'walk', 'walk.h.look': 'look', 'walk.h.jump': 'jump', 'walk.h.run': 'run', 'walk.h.view': 'view', 'walk.h.night': 'night', 'walk.h.back': 'back',
    'walk.h.person': 'first / third person',
    'walk.noGl': 'Walking needs 3D graphics (WebGL), and this browser or device has it switched off.',
    'walk.failed': 'Walking could not start on this device.',
    'walk.model': 'The brick model',
    'walk.sources': 'Sources: ',
    'walk.road': 'On the road',
    // version 10: the boat
    'walk.getIn': 'Get in', 'walk.getOut': 'Get out', 'walk.dockHint': 'Sail to a pier to get out', 'walk.pier': 'On the pier',
    'walk.h.sail': 'forward / back', 'walk.h.steer': 'turn', 'walk.h.getOut': 'get out', 'walk.h.sailTouch': 'sail and steer',
    // version 11: the car
    'walk.noRoom': 'No room to get out here', 'walk.h.driveTouch': 'drive and steer',
    // ---- the city (render.js)
    'city.soon': 'Coming soon',
    'board.more': 'E · Read more'
  };

  var TR = {
    'home.tag': 'Şehrin',
    'home.how': 'Nasıl oynanır',
    'home.lead': 'Bir set seç ve kılavuzuna bakarak kur. Koyduğun her tuğla burada, şehrinde durur.',
    'home.cityAria': 'Şehrin',
    'home.cityPicAria': 'Şehrin yukarıdan görünüşü',
    'home.walk': 'Şehirde gez',
    'home.plotsAria': 'Setler ve arsalar',
    'home.emptyPlot': 'Boş arsa',
    'home.open': '{name} setini aç',
    'home.bricks': '{n} tuğla',
    'home.out': '{total} tuğladan {n|poss} kutudan çıktı',
    'home.finished': 'Bitti',
    'home.build': 'Kur',
    'home.keep': 'Kurmaya devam et',
    'home.noFiles': 'Oyun dosyaları yüklenemedi. Lütfen sayfayı yenile.',
    'sound': 'Ses',
    'sound.toggle': 'Sesi aç ya da kapat',
    'sound.on': 'Ses açık (kapatmak için tıkla)',
    'sound.off': 'Ses kapalı (açmak için tıkla)',
    'lang': 'Dil',
    'close': 'Kapat',
    'closeEsc': 'Kapat (Esc)',
    'cancel': 'Vazgeç',
    'pct': '%{n}',
    'top.city': 'Şehir',
    'top.cityTitle': 'Şehrine dön',
    'top.progTitle': 'Kutudan çıkan tuğlalar',
    'top.prog': '{n} / {total}',
    'top.walk': 'İçinde gez',
    'top.walkTitle': 'Küçük bir tuğla figürle binanın içinde dolaş',
    'top.menu': 'Menü',
    'menu.how': 'Nasıl oynanır',
    'menu.howSub': 'Amaç ve kontroller',
    'menu.gfx': 'Grafik',
    'menu.auto': 'Otomatik',
    'menu.low': 'Düşük',
    'menu.high': 'Yüksek',
    'menu.save': 'Dosyaya kaydet',
    'menu.saveSub': 'Tüm ilerlemeni tek bir dosya olarak indir',
    'menu.load': 'Dosyadan yükle',
    'menu.loadSub': 'Kaydettiğin bir dosyadan ilerlemeni geri getir',
    'menu.copy': 'Kayıt kodunu kopyala',
    'menu.copySub': 'İlerlemeni metin olarak kopyala, başka bir yere yapıştır',
    'menu.paste': 'Kayıt kodunu yapıştır',
    'menu.pasteSub': 'Kopyaladığın metinden ilerlemeni geri getir',
    'menu.undoLoad': 'Son yüklemeyi geri al',
    'menu.undoLoadSub': 'Yüklemeden önceki ilerlemene dön',
    'menu.reset': 'Baştan başla',
    'menu.resetSub': 'Tüm tuğlaları sök ve 1. adımdan başla',
    'menu.resetArmed': 'Baştan başlamak için yine tıkla',
    'menu.resetArmedSub': 'Bu setin bütün tuğlaları sökülür (Ctrl+Z geri getirir)',
    'note.restarted': 'Baştan başladın. 1. adım seni bekliyor.',
    'book.aria': 'Kılavuz',
    'book.chapters': 'Bölümler',
    'book.chaptersTitle': 'Kılavuzun tüm bölümleri',
    'book.prev': 'Önceki sayfa',
    'book.prevTitle': 'Önceki sayfa (Page Up)',
    'book.next': 'Sonraki sayfa',
    'book.nextTitle': 'Sonraki sayfa (Page Down)',
    'book.page': 'Sayfa {p} / {n}',
    'book.step': 'Adım {s} / {n}',
    'book.rowTitle': 'Adım {n}: {title}',
    'book.partTitle': '{name} (tıkla: kutuda göster)',
    'book.picTitle': 'Büyüt ve yakından bak',
    'book.picAlt': 'Binanın {n}. adımdan sonraki hâli',
    'book.turned': 'Bina çevrildi',
    'book.chapter': 'Bölüm {n}',
    'book.stepOne': 'adım {n}',
    'book.steps': 'adım {a}–{b}',
    'book.pageOne': 'sayfa {n}',
    'book.pages': 'sayfa {a}–{b}',
    'fin.title': 'Binan tamamlandı!',
    'fin.perfect': 'Harika! {name} tamamlandı.',
    'fin.done': '{name} tamamlandı!',
    'fin.match': 'Kılavuza uyum:',
    'fin.walk': 'İçinde gez',
    'fin.right': '✓ {total} tuğladan {n|poss} kılavuzdakiyle birebir aynı',
    'fin.right0': '✓ {total} tuğlanın hiçbiri kılavuzdakiyle aynı değil',
    'fin.colour.one': '{n} tuğla başka renkte',
    'fin.colour.other': '{n} tuğla başka renkte',
    'fin.moved.one': '{n} tuğla başka bir yerde ya da farklı yöne dönük',
    'fin.moved.other': '{n} tuğla başka bir yerde ya da farklı yöne dönük',
    'fin.absent.one': 'Kılavuzdaki {n} tuğla yerleştirilmedi',
    'fin.absent.other': 'Kılavuzdaki {n} tuğla yerleştirilmedi',
    'fin.spare.one': '{n} tuğla kılavuzda yok',
    'fin.spare.other': '{n} tuğla kılavuzda yok',
    'fin.step': 'Adım {n}',
    'fin.stepTitle': 'Kılavuzda {n}. adımı aç',
    'fin.more': 've {n} tane daha',
    'view.aria': '3B yapım alanı. Elindeki tuğlanın gideceği yere tıkla.',
    'view.undo': 'Geri al',
    'view.undoTitle': 'Geri al (Ctrl+Z)',
    'view.redo': 'Yinele',
    'view.redoTitle': 'Yinele (Ctrl+Y)',
    'view.remove': 'Kaldır',
    'view.removeTitle': 'Tuğla sök: kaldırmak için bir tuğlaya tıkla (E). Sağ tık da kaldırır.',
    'view.compare': 'Kılavuzla karşılaştır',
    'view.compareTitle': 'Kılavuzdan farklı tuğlaları işaretle, eksik olanları göster',
    'view.views': 'Görünüm',
    'view.3d': '3B',
    'view.top': 'Üst',
    'view.front': 'Ön',
    'view.side': 'Yan',
    'view.showStep': 'Adımı göster',
    'view.showStepTitle': 'Görünümü bu adımın kurulduğu yere çevir',
    'view.help': 'Sürükle: çevir · tekerlek: yakınlaştır · sağ tık: kaldır · ok tuşları: tuğlayı kaydır',
    'view.slide': 'Az önce koyduğun tuğlayı kaydır',
    'view.slideU': 'Uzağa', 'view.slideUTitle': 'Bir birim uzağa kaydır',
    'view.slideL': 'Sola', 'view.slideLTitle': 'Bir birim sola kaydır',
    'view.slideR': 'Sağa', 'view.slideRTitle': 'Bir birim sağa kaydır',
    'view.slideD': 'Yakına', 'view.slideDTitle': 'Bir birim yakına kaydır',
    'lb.hint': 'Sürükle: çevir · tekerlek: yakınlaştır · sağ tuş: kaydır',
    'lb.out': 'Uzaklaştır',
    'lb.in': 'Yakınlaştır',
    'nogl.title': '3B kullanılamıyor',
    'nogl.text': 'Bu tarayıcı 3B grafiği (WebGL) başlatamadı. Başka bir tarayıcı dene ya da tarayıcı ayarlarından donanım hızlandırmayı aç.',
    'lbl.take': 'Bir tane daha al: {name}',
    'lbl.remove': 'Kaldır: {name}',
    'lbl.left': 'Kutuda {n}x kaldı',
    'lbl.turnIt': 'Çevir (R)',
    'lbl.needs': 'Gereken: {name}',
    'lbl.inWay': 'Yolda başka bir tuğla var',
    'lbl.noFit': 'Elindeki {name} buraya sığmıyor',
    'lbl.youHave': 'Elindeki: {name} (yine de buraya koyabilirsin)',
    'lbl.inColour': 'Renk: {colour} (seninki {mine})',
    'lbl.noRoom': 'Burada yer yok',
    'diff.needs': 'Buraya şu tuğla gerekiyor: {name}.',
    'diff.turned': 'Doğru tuğla, ama öbür yöne dönük. Çevir (R).',
    'diff.off': 'Doğru tuğla, ama yerinden kaymış.',
    'diff.colour': 'Renk farklı: kılavuzda {colour}.',
    'note.noRoom': 'Orada yer yok.',
    'note.takeFirst': 'Önce kutudan bir tuğla al.',
    'note.outlineBlocked': 'Bu çerçevede başka bir tuğla var. Önce onu kaldır.',
    'note.notInBox': 'Bu tuğla bu kutuda yok.',
    'note.noneLeft.one': 'Bundan tek bir tane var, o da yerleştirildi. Yanlış yerdeyse “Kılavuzla karşılaştır” düğmesine bas.',
    'note.noneLeft.other': 'Bundan {n} tane var, hepsi yerleştirildi. Biri yanlış yerdeyse “Kılavuzla karşılaştır” düğmesine bas.',
    'note.sameAllWays': 'Bu parça her yönden aynı görünüyor.',
    'note.noFlip': 'Bu parça ters çevrilemez.',
    'note.alt': 'Kutudan aynısından bir tane daha almak için Alt tuşunu basılı tutup yerleştirilmiş bir tuğlaya tıkla.',
    'note.walkNotReady': 'Gezinti henüz hazır değil. Birazdan yine dene.',
    'note.walkFailed': 'Gezinti bu sefer başlayamadı.',
    'cmp.differ.one': '{n} tuğla farklı (turuncu)',
    'cmp.differ.other': '{n} tuğla farklı (turuncu)',
    'cmp.none': 'Farklı tuğla yok',
    'cmp.missing': '{n} tuğla eksik',
    'box.aria': 'Tuğla kutusu',
    'box.navAria': 'Kutunun bölmeleri',
    'box.boxAria': 'Kutudaki tuğlalar',
    'box.other': 'Diğer',
    'box.navTitle': 'Kutuda göster: {group}',
    'box.tileAria': '{name}, {n} tane kaldı',
    'hand.turn': 'Çevir',
    'hand.turnTitle': 'Elindeki tuğlayı çevir (R)',
    'hand.flip': 'Ters çevir',
    'hand.flipTitle': 'Baş aşağı çevir (F)',
    'hand.help': 'Bulmama yardım et',
    'hand.helpTitle': 'Açıkken, bu adımda gereken tuğlalar kutuda hafifçe parlar',
    'hand.take': 'Kutudan bir tuğla al',
    'hand.nothing': 'Elinde tuğla yok',
    'hand.in': 'Elinde: {name}',
    'hand.title': '{name} (kutuda {n} tane kaldı)',
    'hand.aria': 'Elinde: {name}, {n} tane kaldı',
    'piece.name': '{size} {kind}',
    'piece.nameC': '{size} {kind}, {colour}',
    'piece.h': ' ({h})',
    'piece.tallB.one': '{n} tuğla yüksekliğinde',
    'piece.tallB.other': '{n} tuğla yüksekliğinde',
    'piece.tallP.one': '{n} plaka yüksekliğinde',
    'piece.tallP.other': '{n} plaka yüksekliğinde',
    'start.lead': 'Resimli bir kılavuzla, adım adım tuğlalardan binalar kur. Her set sonra şehrinde yerini alır ve içinde gezebilirsin.',
    'start.s1': '1. Kılavuza bak',
    'start.s1t': 'Her adım, gereken tuğlaları ve binanın o adımdan sonraki hâlini gösterir.',
    'start.s2': '2. Tuğlayı kutuda bul',
    'start.s2t': 'Kutuda tam olarak bu binanın ihtiyacı olan tuğlalar var.',
    'start.s3': '3. Yerine koy',
    'start.s3t': 'Kılavuzdaki resimde gösterilen yere tıkla (ya da dokun). Setin şehrinde büyür.',
    'start.k1': '<b>Kılavuz:</b> oklar (ya da <kbd>Page Up</kbd> / <kbd>Page Down</kbd>) sayfaları çevirir; üzerinde çalışmak için bir adıma tıkla. “Bölümler” bölüm listesini açar. Büyük görmek için bir bina resmine tıkla.',
    'start.k2': '<b>Kurma:</b> görünümü çevirmek için sürükle; yakınlaştırmak için tekerleği çevir ya da iki parmağınla sıkıştır; kaydırmak için orta tuşla ya da iki parmakla sürükle. <kbd>R</kbd> elindeki tuğlayı çevirir, <kbd>F</kbd> ters çevirir, ok tuşları onu bir birim kaydırır (dokunmatik ekranda küçük oklar az önce koyduğun tuğlayı kaydırır), <kbd>E</kbd> tuğla kaldırır (sağ tık da kaldırır), <kbd>Ctrl</kbd>+<kbd>Z</kbd> geri alır. <kbd>Alt</kbd> tuşunu basılı tutup bir tuğlaya tıklarsan kutudan aynısından bir tane daha alırsın.',
    'start.k3': '<b>Yanlış tuğla mı?</b> Sorun değil. “Kılavuzla karşılaştır” neyin farklı olduğunu gösterir.',
    'start.k4': '<b>Şehrin:</b> sol üstteki “Şehir” seni tüm setlerine geri götürür. “Şehirde gez” ve “İçinde gez” ile binalarının arasında dolaşabilirsin.',
    'start.start': 'Kurmaya başla',
    'start.build': '{name} kur',
    'start.back': 'Kurmaya dön',
    'start.look': 'Sadece şehre bir göz at',
    'bk.counts': '{total} tuğladan {n|poss}',
    'bk.counts0': '{total} tuğladan hiçbiri',
    'bk.loadFail': 'Yüklenemedi',
    'bk.loadFailText': 'Bu tarayıcı, oyunun ilerlemeyi kaydetmesine izin vermedi.',
    'bk.notSave': 'Bu bir Bricks World kaydı değil',
    'bk.notSaveFile': 'Dosya kayıtlı bir ilerleme olarak okunamadı. Hiçbir şey değişmedi.',
    'bk.notSaveText': 'Metin kayıtlı bir ilerleme olarak okunamadı. Hiçbir şey değişmedi.',
    'bk.savedOn': 'Kayıt tarihi: {date}, {time}.',
    'bk.inSave': 'Bu kayıtta',
    'bk.haveNow': 'Şu an sende',
    'bk.wouldGet': 'Geri gelecek olan',
    'bk.replaces': 'Yüklenen kayıt, şu anki ilerlemenin yerini alır. Menüdeki “Son yüklemeyi geri al” ile bir kez geri dönebilirsin.',
    'bk.loadQ': 'Bu ilerleme yüklensin mi?',
    'bk.loadIt': 'Yükle',
    'bk.saving': 'Tarayıcın “{name}” dosyasını kaydediyor. Onu güvenli bir yerde sakla; “Dosyadan yükle” ile bu ya da başka bir bilgisayarda geri getirebilirsin.',
    'bk.noDownload': 'Bu tarayıcı indirmeye izin vermedi. Bunun yerine “Kayıt kodunu kopyala” seçeneğini kullan.',
    'bk.blocked': 'Dosya görünmezse burada indirmeler engellenmiş demektir: bunun yerine “Kayıt kodunu kopyala” seçeneğini kullan.',
    'bk.savedTitle': 'İlerleme dosyaya kaydedildi',
    'bk.saveFail': 'Dosya kaydedilemedi',
    'bk.codeAria': 'Kayıt kodu',
    'bk.copying': 'Kopyalanıyor…',
    'bk.yourCode': 'Kayıt kodun',
    'bk.keepIt': 'Saklamak için bir nota ya da mesaja yapıştır. “Kayıt kodunu yapıştır” ile geri getirebilirsin.',
    'bk.copyAgain': 'Yine kopyala',
    'bk.copied': 'Kopyalandı. Kod {n} KB uzunluğunda.',
    'bk.copyFail': 'Kendiliğinden kopyalanamadı: aşağıdaki metni seç ve kopyala (Ctrl+C).',
    'bk.pastePh': 'Kayıt kodunu buraya yapıştır',
    'bk.pasteTitle': 'Kayıt kodunu yapıştır',
    'bk.readIt': 'Oku',
    'bk.undoQ': 'Son yüklemeden öncesine dönülsün mü?',
    'bk.goBack': 'Geri dön',
    'walk.backBuild': 'Kurmaya dön',
    'walk.back': 'Geri',
    'walk.night': 'Gece',
    'walk.day': 'Gündüz',
    'walk.makeNight': 'Geceye geç',
    'walk.makeDay': 'Gündüze geç',
    'walk.first': 'Birinci şahıs',
    'walk.third': 'Üçüncü şahıs',
    'walk.first1': '1. şahıs',
    'walk.third3': '3. şahıs',
    'walk.capture': 'Fareyi yakala',
    'walk.release': 'Fareyi bırak',
    'walk.captureTitle': 'Tuşa basmadan fareyi oynatarak dön. Esc fareyi geri verir.',
    'walk.locked': 'Fare yakalandı: etrafa bakmak için fareyi oynat. Geri almak için tıkla ya da Esc’ye bas.',
    'walk.read': 'Tabelayı oku',
    'walk.move': 'Yürü',
    'walk.jump': 'Zıpla',
    'walk.view': 'Görünüm',
    'walk.k.stick': 'Sol çubuk', 'walk.k.drag': 'Sürükle', 'walk.k.space': 'Boşluk', 'walk.k.jumpBtn': 'Zıpla', 'walk.k.viewBtn': 'Görünüm',
    'walk.h.walk': 'yürü', 'walk.h.look': 'bak', 'walk.h.jump': 'zıpla', 'walk.h.run': 'koş', 'walk.h.view': 'görünüm', 'walk.h.night': 'gece', 'walk.h.back': 'geri',
    'walk.h.person': 'birinci / üçüncü şahıs',
    'walk.noGl': 'Gezinti için 3B grafik (WebGL) gerekiyor, ama bu tarayıcıda ya da cihazda kapalı.',
    'walk.failed': 'Gezinti bu cihazda başlayamadı.',
    'walk.model': 'Tuğla modeli',
    'walk.sources': 'Kaynaklar: ',
    'walk.road': 'Yolda',
    // sürüm 10: tekne
    'walk.getIn': 'Bin', 'walk.getOut': 'İn', 'walk.dockHint': 'İnmek için bir iskeleye yanaş', 'walk.pier': 'İskelede',
    'walk.h.sail': 'ileri / geri', 'walk.h.steer': 'dön', 'walk.h.getOut': 'in', 'walk.h.sailTouch': 'sür ve dön',
    'walk.noRoom': 'Burada inecek yer yok', 'walk.h.driveTouch': 'sür ve direksiyonu çevir',
    'city.soon': 'Yakında',
    'board.more': 'E · Devamını oku'
  };

  var DICT = { en: EN, tr: TR };
  var cur = 'en', listeners = [];

  function browserLang() {
    try { var l = String((typeof navigator !== 'undefined' && (navigator.language || (navigator.languages && navigator.languages[0]))) || ''); return /^tr/i.test(l) ? 'tr' : 'en'; } catch (e) { return 'en'; }
  }

  /* ---- Turkish suffixes after a number: the suffix follows how the number is read aloud ("201'i", "3'ü", "40'tan", "6'sı") */
  var ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
  var TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
  function spoken(n) {
    n = Math.abs(Math.floor(+n || 0));
    if (n === 0) return 'sıfır';
    if (n % 10) return ONES[n % 10];
    if (n % 100) return TENS[Math.floor(n / 10) % 10];
    if (n % 1000) return 'yüz';
    if (n % 1000000) return 'bin';
    if (n % 1000000000) return 'milyon';
    return 'milyar';
  }
  function suffix(word, type) {
    var w = String(word).toLocaleLowerCase('tr'), v = '', i;
    for (i = w.length - 1; i >= 0; i--) if ('aeıioöuü'.indexOf(w[i]) >= 0) { v = w[i]; break; }
    var back = 'aıou'.indexOf(v) >= 0, last = w[w.length - 1], endsV = 'aeıioöuü'.indexOf(last) >= 0;
    var i4 = v === 'a' || v === 'ı' ? 'ı' : v === 'e' || v === 'i' ? 'i' : v === 'o' || v === 'u' ? 'u' : 'ü';
    var e2 = back ? 'a' : 'e', hard = 'çfhkpsşt'.indexOf(last) >= 0;
    switch (type) {
      case 'poss': return (endsV ? 's' : '') + i4;
      case 'acc': return (endsV ? 'y' : '') + i4;
      case 'dat': return (endsV ? 'y' : '') + e2;
      case 'abl': return (hard ? 't' : 'd') + e2 + 'n';
      case 'loc': return (hard ? 't' : 'd') + e2;
      default: return '';
    }
  }
  function numSfx(n, type) { return String(n) + '’' + suffix(spoken(n), type); }

  function fill(s, vars) {
    if (!vars) return s;
    return s.replace(/\{(\w+)(?:\|(\w+))?\}/g, function (m, k, f) {
      if (!vars.hasOwnProperty(k)) return m;
      var v = vars[k];
      return f ? numSfx(v, f) : String(v);
    });
  }
  function t(key, vars) {
    var s = DICT[cur][key];
    if (s == null) s = EN[key];
    if (s == null) return key;
    return fill(s, vars);
  }
  function tn(key, n, vars) {
    var v = {}; for (var k in vars || {}) v[k] = vars[k];
    if (v.n == null) v.n = n;
    return t(key + (n === 1 ? '.one' : '.other'), v);
  }
  // a text field of game data: obj.tr[field] in Turkish (when present), else the English obj[field]
  function d(obj, field) {
    if (!obj) return '';
    if (cur === 'tr' && obj.tr && obj.tr[field] != null) return obj.tr[field];
    return obj[field];
  }
  function lang() { return cur; }
  function lower(s) { try { return String(s).toLocaleLowerCase(cur === 'tr' ? 'tr' : 'en'); } catch (e) { return String(s).toLowerCase(); } }
  function upper(s) { try { return String(s).toLocaleUpperCase(cur === 'tr' ? 'tr' : 'en'); } catch (e) { return String(s).toUpperCase(); } }
  // Fredoka has no ğ, ş, İ: Turkish texts use Nunito for headings (style.css does the same through html[lang="tr"])
  function display() { return cur === 'tr' ? "Nunito, 'Segoe UI', sans-serif" : "Fredoka, 'Trebuchet MS', sans-serif"; }
  function displayWeight(w) { return cur === 'tr' ? Math.min(900, (+w || 600) + 200) : w; }
  function setLang(l, quiet) {
    l = l === 'tr' ? 'tr' : 'en';
    var changed = l !== cur;
    cur = l;
    try { if (typeof document !== 'undefined') document.documentElement.lang = l; } catch (e) {}
    if (changed && !quiet) listeners.slice().forEach(function (fn) { try { fn(l); } catch (e) { if (typeof console !== 'undefined') console.warn('i18n listener', e); } });
    return changed;
  }
  function onChange(fn) { if (typeof fn === 'function' && listeners.indexOf(fn) < 0) listeners.push(fn); }
  function offChange(fn) { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }
  // static texts in the page: data-i18n (text), data-i18n-html, data-i18n-title, data-i18n-aria (aria-label), data-i18n-ph (placeholder)
  function applyStatic(root) {
    root = root || (typeof document !== 'undefined' ? document : null); if (!root || !root.querySelectorAll) return;
    var A = [['data-i18n', function (e, s) { if (e.textContent !== s) e.textContent = s; }], ['data-i18n-html', function (e, s) { if (e.innerHTML !== s) e.innerHTML = s; }],
      ['data-i18n-title', function (e, s) { e.title = s; }], ['data-i18n-aria', function (e, s) { e.setAttribute('aria-label', s); }], ['data-i18n-ph', function (e, s) { e.placeholder = s; }]];
    A.forEach(function (a) { Array.prototype.forEach.call(root.querySelectorAll('[' + a[0] + ']'), function (e) { a[1](e, t(e.getAttribute(a[0]))); }); });
  }

  // the language before any save is read: the browser's
  setLang(browserLang(), true);

  BF.i18n = { t: t, tn: tn, d: d, lang: lang, setLang: setLang, onChange: onChange, offChange: offChange, browserLang: browserLang,
    lower: lower, upper: upper, display: display, displayWeight: displayWeight, applyStatic: applyStatic, numSfx: numSfx, _spoken: spoken, _suffix: suffix, EN: EN, TR: TR };
})();
if (typeof module !== 'undefined') module.exports = BF.i18n;
