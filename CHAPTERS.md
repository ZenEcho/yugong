# 《愚公移山》山志八篇

故事由当年的孩子讲述。十六幅绘景、四个三维镜头和十六句旁白构成八段独立短片，每段 10 秒。下表的链接指向游戏使用的本地影片。

|地点|初见|功成|
|---|---|---|
|听泉洞|[石壁里的河](public/chapters/0.mp4)|[踏水轮](public/chapters/1.mp4)|
|悬钟栈道|[脚下的深谷](public/chapters/2.mp4)|[鸣石](public/chapters/3.mp4)|
|倒悬天井|[脚下的星星](public/chapters/4.mp4)|[开山印](public/chapters/5.mp4)|
|祭天台|[那年冬天](public/chapters/6.mp4)|[山神之力](public/chapters/7.mp4)|

## 制作记录

每段 240 帧，1920 × 864，24 fps。内置 ImageGen 绘制原画。Depth Anything V2 Small 估算深度，Metal 渲染三维布景、镜头、景深、云雾、水花、枫叶、星光与风雪。功成篇的水轮、铜钟、开山印、浮空山体分别独立建模和渲染，每个特写 84 帧。标题字使用 Ma Shan Zheng，许可见 [OFL](public/OFL.txt)。画面有对白字幕，同名 WebVTT 文件含旁白与声音描述。

旁白采用本机 Qwen3-TTS CustomVoice 内置男声 uncle_fu，逐句选段和后期处理。八首器乐与环境音效由程序合成。最终交付为 H.264 视频和 48 kHz 立体声 AAC 音轨，播放无需模型。原画、深度图、声音分轨和渲染源码保存在「愚公移山-山志短片制作工程.zip」。

## 原画共用提示词

每幅的完整提示词为共用段、一个空格和该幅的镜头段。编号对应同名影片，a、b 分别对应首尾原画。

Use case: stylized-concept. One cinematic keyframe, ultra wide 2.22:1 landscape edge-to-edge composition. Original epic Chinese mythological animated feature about Yu Gong moving mountains in ancient northern China. Luminous cinematic realism with hand painted edges, subtle broken brushwork, tactile oil and gouache detail, vivid and extremely accomplished. A quiet moment from a vast epic, believable lived reality. Sublime, striking composition, strong chiaroscuro, ink-dark petrol blue, jade shadows and radiant gold, tiny accents of vermilion. Subtle 35mm anamorphic lens character, sophisticated color grade, very dimensional lighting and depth, rich intricate textures. NO words, no text, calligraphy, watermarks, signatures, no borders, no black bars, no paneling. No modern objects or people, no sci-fi, no kitsch, not anime.

## art/0a.png

Wide establishing shot FROM INSIDE a vast mysterious dry cave cathedral, an ancient Chinese water mill. A colossal abandoned wooden overshot waterwheel at the RIGHT THIRD, seen almost edge on at 40 degrees, curved rim, heavy spokes, weathered black timber and moss on paddles. A desiccated stone channel full of angular grey boulders leads from bottom center to a wall of rocks blocking the spring. A lone brave child of seven in ochre hemp robe with black hair in a single topknot, a tiny red cord, seen very small from behind holding up a glowing round amber lantern on a rock near the center. A distant arch of pale blue-green daylight in upper left sends shafts of light into the huge, blue-black misty cavern. Tiny candles on rough scaffolding. The spring has dried up. Stillness, silence, suspense. No water visible except some drops on glistening wet rocks.

## art/0b.png

Tender, dramatic EXTREME CLOSE UP shot of a seven year old Chinese village boy in ragged ochre tunic, with black hair in one tiny topknot tied with a thin red cord. His expression is rapt concentration and silent amazement, his cheek and one ear pressed flush against a towering vertical wall of wet fissured dark rock occupying left third, listening for the river inside. His wide soft brown eyes gazing down and toward viewer's right. Tiny fingers of one child hand splayed on the stone below his face. An ochre lantern out of frame lights his ruddy dusty freckled face from the right while a soft turquoise rim light grazes the rocks, a droplet on green moss reflecting gold. Eyes and skin tack sharp, weathered rock texture with cracks in focus, tiny bokeh of distant amber lamplights far behind in black shadows of a vast dark cave. Cinematic anatomy and sentiment.

## art/1a.png

Dramatic dynamic close action insert from just above the ground in the depths of a dark cave. A furious torrent of pure white turquoise spring water breaking through a newly opened crevice between large dark broken moss-covered boulders, blasting into the air TOWARDS camera. Brilliant low warm golden light from behind refracts through the spray. Streaming jets, a few large jagged chunks of slate and drops of water suspended in mid flight, glittering like molten silver and bronze. A rough ancient stone channel beneath leads to viewer. A very distant out-of-focus amber lantern in darkness at right. Shallow focus, strong graphic silhouette of rocks on either side. No people. No waterfall, this is a powerful burst from rock at ground level, exhilarating.

## art/1b.png

Breathtaking wide shot of a towering ancient Chinese wooden overshot WATERWHEEL brought back to life INSIDE a vast cave, in luminous ecstasy. The monumental upright wooden millwheel dominates right center, in three-quarter side view, thick dark timber rim, elegant radial spokes, water overflows the wooden paddles in glittering veils and streams. A clear jade turquoise river races around the bottom of the wheel from right to lower left foreground. A dark timber footbridge at left with a TINY 7-year old child in ochre and his white-haired grandfather in blue robe and long flowing bright vermilion scarf standing together looking on from behind. Through a natural stone arch at upper left the blazing golden sun pours slanting sunbeams onto the waterfall. Gold caustics. Glowing turquoise underlit water reflections. Awe, relief and joy, almost sacred.

## art/2a.png

Establishing shot of an extremely narrow weathered wooden plank path clinging to the side of a breathtaking 1000 metre vertical wall of granite in China. The camera high over a chasm, looking steeply down past bronze chain railings and missing, broken planks and thick ropes suspended OVER NOTHING from rocky pillars in foreground at bottom right toward a distant covered dark timber pavilion built into the cliff face to left center, sheltering a huge, distinctly readable verdigris BRONZE BELL. A tiny Chinese farmer father in dark indigo tunic and straw hat with woven baskets on his shoulder pole, back to us, cautiously crossing mid frame. Strands of vermilion fabric tied to posts stretching out into the wind. The canyon below opens to swirls of pale luminous cloud and miles of razor-edged blue mountains in the golden slanting light of an autumn sunset. A dizzying height, poetic ancient engineering suspended in the sky, detailed ropes, irregular timber. No Chinese writing or symbols.

## art/2b.png

Stomach-dropping first person view STRAIGHT DOWN through a large broken gap in perilous dark weathered wooden plank path bolted into the rock wall, almost 90 degrees down. At bottom center only the very tips of two feet of an ancient Chinese farmer in handwoven straw sandals and indigo wrapped leggings, about to step over the gap. Splintered jagged wood, rusty chains and worn rope on the left, sharp textures of the boards with a single bright red maple leaf caught in a crack. In the center through the large gap, spectacular endless fall of vertical blue cliffs, luminous silver-blue mist, a threadlike golden river a thousand meters far below. Gale of wind, raking gold light against cobalt shadows. Far sense of vertigo. No sky, no face, no modern shoes, no blood or injury.

## art/3a.png

EXTREME MACRO from the side under a mountain bell tower. The worn circular end-grain of a large heavy, suspended red-lacquered cylindrical horizontal timber bell striker, meticulously lashed in old hemp rope and hanging from two chains, on the LEFT, a mere handspan away from the raised, round, sunburst striking medallion on the flank of a massive ancient Chinese bronze temple bell on the RIGHT. Dark mottled verdigris turquoise patina with worn golden ridges, gorgeously intricate Chinese archaic cloud patterns and orderly raised bronze studs. Only a portion of this huge bell is visible. A luminous blazing thin slit of golden sunset through the gap in the center, air filled with tiny flecks of illuminated dust, frayed vermilion ribbon knot. Tight profile composition, tactile, moment immediately BEFORE impact. No people, no inscriptions, no characters.

## art/3b.png

Dramatic, iconic wide shot in silhouette of a gigantic old Chinese verdigris bronze temple bell studded with embossed cloud relief hanging on chains in an open timber belfry high on a cliff, at the LEFT third. A seven year old Chinese boy with topknot, in ochre hemp clothes, very small and back-facing silhouette in foreground just to right of bell gazing at the entire mountain range opening out before us. A long vermilion ribbon blowing far toward the right from the bell. Sunlight turning the rim of the bell to brilliant gold. In the distance dozens of white birds erupt into the sky in a rising curved flight across the golden sun between sharp mountain precipices, thick foaming waves of clouds pour like water through jade-blue ravines, eternal sky. Epic, triumphant, 24mm lens. No characters, no inscriptions, no lettering.

## art/4a.png

Awe-inspiring WIDE establishing shot, looking out over a vast subterranean vertical shaft like an inverted sky in the hollow heart of a mountain. Dark jagged basalt cliffs descend hundreds of metres and rise into impenetrable midnight navy mist above, a maze of tiny wooden walkways with pinprick orange lanterns circling them. Two enormous tilted circular bronze solar mirrors on opposite sides of a rough stone causeway, on archaic yokes with ornate bronze rims, leaning toward the center. At the center of the chasm an ancient, unlit, altar approached by the causeway. Tiny lone boy with a round lantern. Inky black, glasslike mirror pool below studded with what looks like the entire Milky Way, a galaxy of cyan reflected starlight. The bottom of the frame is illuminated from below, the top is dark. Cold lunar blue with jade lights and bronze. Wonder and mystery. No actual sky visible, no beam from above.

## art/4b.png

An intimate dreamlike overhead closeup looking DOWN at still black clear water like a mirror, reflecting the beautiful face and rusty ochre shoulders of a seven year old Chinese village boy looking directly down into the pool. A quiet open-mouthed expression of wonder in his large warm dark eyes, black hair tied in one tiny top knot with red cord. Etherial tiny cyan points of starlight, constellations like the Milky Way, glitter under and around his softly reflected face, one glowing amber lamp at upper left edge reflecting as indistinct bokeh, the subtle circular ripples of one drop spread outward in the foreground. The boy's face only visible as reflection, no actual figure in frame. A thin rugged jade stone edge of the pond diagonally across bottom corner. Rich luminous black blues, his face softly rimmed with golden light. Magical stillness, perfectly clear, poetic. No letters, no lines connecting stars.

## art/5a.png

Epic macro three-quarter view of a single spectacularly intricate circular ancient Chinese BRONZE MIRROR catching the very first ray of sunlight in a subterranean chamber. The mirror disk at left, tilted at a severe angle, hammered warm reflective metal face, aged verdigris bronze rim engraved with gorgeous concentric repeating cloud and thunder patterns, hinged on two bronze pivots of a roughly carved wooden stand. A blazing beam of light hits the mirror and bounces diagonally toward a SECOND IDENTICAL mirror small in the out-of-focus background to the right. Thousands of flecks of crystalline dust glow like stars in the diagonal shaft of light. The background is dark, wet, jade and midnight blue vertical stone walls, a few amber dots of distant lanterns. Dramatic precision and mystery. NO text, no characters, no numbers, no modern optics, no hands.

## art/5b.png

The glorious moment when the roof of a cathedral-sized ancient rock shaft has just been pierced. One divine, powerful shaft of brilliant white-gold sunlight pours straight down from a small broken opening high overhead through vast darkness onto a precious square ancient carved seal of dark jade with a rough golden three-peaked mountain-shaped knob, carved gold inlay contours on its sides, levitating just over a weathered rock pedestal in the center. Camera low, the relic at center, strong backlight. Small angular pebbles and golden glints of dust rise into this beam. A mirror pool reflects the shaft, strong circular ripples spread away, two ancient circular bronze sun mirrors on wooden stands flank the pedestal like silhouettes in background on opposite sides. Luminous turquoise wet cliffs, chains and wooden balconies disappear high up into mist. Fantastical yet believable epic depth and scale. No figures, no symbols or writing.

## art/6a.png

Enormous solemn aerial establishing shot of a windswept high mountain sacrificial terrace on a snowy winter summit. A broad worn flight of gray flagstone stairs snakes along a razor-edged snowy ridge from lower left up to a magnificent circular platform open to the heavens at center right, ringed by tall weathered stone monoliths and two glowing bronze braziers with thin trailing smoke. Two tiny climbers in indigo and ochre with one long vermilion scarf, backs to us ascending toward the altar. Wind-swept red fabric banners. A sea of immense rugged peaks with streaks of snow breaking through rolling slate blue clouds, vast mountains like islands, one thin line of pale peach gold predawn sky on horizon beneath immense dark storm clouds. Delicate snow highlights. A sense of silence, high altitude and immense distance. No buildings, no large temple. No falling snow, snow on the ground.

## art/6b.png

Intense intimate CLOSE PORTRAIT of an unadorned poor ancient Chinese peasant of nearly ninety named Yu Gong, very deeply weathered ruddy bronze skin, his eyes closed in prayer, head bowed, facing right in three quarter profile, strong high cheekbones, thick silver-white brows, long full wind-swept white beard, stray thin strands escaping from his high white topknot. He wears a frayed, coarse dark indigo hemp robe and old vermilion scarf, his two deeply lined calloused hands cupped one around the other in traditional respectful salute just below his chin, specks of frost and snow in his beard. His face occupies central LEFT, the right third is completely out of focus with a warm amber brazier bokeh and cold misty blue snowy mountains at dawn. Breathtaking warmth and quiet dignity. Amber light from a fire below, arctic rim light, shallow depth of field, tactile natural anatomy. No hat, no armor, no jewelry, no incense.

## art/7a.png

EXTREME CLOSE UP, profile view at sunrise of an ancient Chinese farmer's deeply wrinkled and calloused outstretched right hand held out flat and palm up, his rough frayed indigo hemp sleeve entering from the left, a weathered red cloth tied to his wrist. His fingertips face right, his palm fills most of the lower middle of the frame. A SINGLE angular charcoal gray rock the size of a walnut is miraculously suspended a finger's breadth above the palm, together with a few motes of gold dust and grains of sand floating weightless. A halo of warm sunlight breaking through behind this rock. Background of far out of focus deep blue snowy peaks and golden dawn bokeh high on a mountain top. Tactile ancient hand, beautiful anatomy, quiet astonishment and power. No jewellery. No other body parts, no faces.

## art/7b.png

Extraordinary visually breathtaking grand finale of a myth about moving mountains. In a vast winter dawn of blazing gold and turquoise an entire gigantic mountain peak is lifting bodily out of a rocky mountain range, suspended in the air over a chasm of brilliant luminous golden clouds. Its massive incredible craggy dark jagged rocky underside trailing finer avalanche streams of shattered rock, trees and snow on top rim. Golden sunlight floods through the gap beneath it. Smaller rocks rise around it. In the extreme foreground on a snowy stone platform at lower left third a tiny elderly Chinese villager with long white hair in a topknot, coarse indigo robe and a long flowing vivid vermilion scarf flying to the left raises one arm toward the hovering mountain seen entirely from BEHIND, a small boy in ochre with him. Overwhelming epic scale, as if the earth is defying gravity, one single huge central floating mass above clouds, detailed rubble, dark blue shadows. The mountain is the hero, no giant people, no buildings.
