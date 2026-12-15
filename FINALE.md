# 愚公移山 · 终章《天还亮着》

[成片](public/finale.mp4) · [海报](public/finale.jpg) · [中文字幕及声音说明](public/finale.vtt) · [序章制作记录](PROLOGUE.md)

“我七岁那年，搬走了第一块石头。一转眼，我也成了阿公。”

在序章里，男孩的父亲赶集，翻过两座山，摸黑才能回家。终章由年老的男孩讲述。孙女问山去了哪里，老人指向她脚下的石板。等她父亲赶集回来，窗前那盏灯还没点。

## 分镜

| 秒 | 镜头 | 画面与声音 |
| --- | --- | --- |
| 0–6 | 1–2 | 山谷与竹筐。重回序章，孩子捧起第一块石头。 |
| 6–11 | 3–4 | 手上的皱纹和老人的脸交代岁月。 |
| 11–16 | 5 | 七岁的孙女弯腰捧起最后一块石头。 |
| 16–20 | 6 | 镜头跟着石头翻转下落，触地时碎石和红叶扬起。 |
| 20–28 | 7 | 八秒连续镜头穿过两重岩壁。日光照进山谷，铜管与合唱奏响序章主题。 |
| 28–33.42 | 8 | 群鹤掠过金色麦田。 |
| 33.42–43.5 | 9–11 | 孙女发问，老人的手指向脚下。石板路上响起车铃。 |
| 43.5–54.75 | 12–14 | 赶集的人走上新路，父女在院门口相见。 |
| 54.75–58 | 15 | 回到窗前的两块石头和未点燃的灯。 |
| 58–64 | 16 | 墨色山川，钟声。“献给每一个搬过石头的人”。 |

## 制作与交付

- 画幅 1920 × 864，每秒 24 帧，共 1,536 帧。H.264、Rec.709、AAC 双声道 48 kHz，片头索引支持边下边播。
- 以 ImageGen 生成十一幅新绘景，沿用序章的 `peaks`、`basket` 与 `ink`。人物镜头采用分层绘景和深度网格摄影。落石、穿越山壁和飞鹤用独立三维模型与逐帧渲染，合成光束、尘埃、景深和运动模糊。
- 旁白为本地 Qwen3-TTS 合成的普通话男声，沿用序章音色。音乐与环境声分轨合成，最后按台词调整配乐音量。对白直接入画，WebVTT 另含声音说明。
- 游戏只加载影片、海报与字幕。独立的《终章制作工程》含绘景、深度图、渲染程序、分轨、旁白原声、字幕时间线和重渲染说明。

## 图像生成提示词

每幅新绘景由下列共同提示词加一个空格和对应镜头的提示词生成。文件名对应制作工程的 `art` 目录。

Use case: stylized-concept. One exquisitely composed single cinematic keyframe for an epic mythological animated Chinese feature, about a poor family that has moved two mountains in ancient northern China. Ultra wide 2.22:1 landscape, edge-to-edge picture. Luminous cinematic realism with painterly edges, subtle oil and gouache strokes, intricate tactile detail, physically convincing anatomy. Deep ink-blue and jade shadows, rich chiaroscuro, monumental honey-gold sunlight, tiny accents of vermilion. Gorgeous weathered authentic ancient rural life, restrained emotion, sublime. 35mm anamorphic cinema, sophisticated color grade and atmospheric lighting, highly detailed prestige feature film quality. No typography, no text, watermarks, signatures, borders or black bars. No modern objects, no jewelry, no fantasy costumes, no cartoon look, no split screen.

### hand.png

A tactile close-up insert: a single old farmer's leathered hand with countless fine wrinkles, dirty nails, callouses and clearly raised veins is palm-up holding one dark slate-grey oval river stone the size of a small plum. Wrist emerging from a torn indigo sleeve enters from the left, with a faded thin vermilion cord wrapped twice around the wrist. The single open palm and pebble are the dramatic focal point near the center, cradling it as if remembering childhood. In the distance, silhouettes of jagged mountains disappear into layers of blue clouds and dark cool dawn mist, a thin sliver of golden light catches the stone and outlines the fingers. Extremely shallow focus, 85mm macro, cinematic. No other hands or people.

### grand.png

The grandson is the grandfather now. A tender elderly Chinese villager in his seventies, deeply weathered sun-browned face with smile lines, kindly dark eyes, silver eyebrows, white hair tied into a small high topknot with a thin red cord, short wispy white beard and moustache, dressed in a frayed indigo blue hemp tunic with a modest faded red scarf. An unforgettable cinematic intimate close up of his face in three quarter profile, eyes lowered to our right. A smile starting to form at the edge of the lips. One eye moist with a tear. His head fills the left 60 percent of the composition, his eyes at the center of the height. Incredibly textured face. Seen in the cool deep shadows of a towering blue ravine with one narrow strip of warm rim sunlight from the right touching his white hair and catching his eyes. Blue jade mist behind, out of focus. No one else, no other object in frame.

### girl.png

An expressive child looks joyfully upward to her left as she lifts one single rough grey hand-sized piece of angular slate in BOTH her small hands above the rim of a large woven bamboo rock basket at lower LEFT. A seven year old rural Chinese girl, round little face and warm sunburnt cheeks smudged with a little mud, bright brown eyes, straight wispy bangs, black hair tied into two tiny round side buns with two short thin red ribbons. She wears a very simple ragged ochre-yellow cross-collar hemp tunic with frayed short sleeves and a weathered indigo cloth waist sash. Her smile is gentle, spontaneous and proud. Her face and hands sharply focused. Very close up from slightly below the child's eye level, her face at 60 percent across the frame. One child only. Background out of focus a towering dark slate-blue rocky canyon, an obscured low sun catches her cheek and the wisps of hair. Quiet magical moment before a breakthrough. Shallow focus.

### ask.png

Radiant golden field beneath a late summer sky after the mountain is gone. A seven year old rural Chinese girl, round little face and warm sunburnt cheeks smudged with a little mud, bright brown eyes, straight wispy bangs, black hair tied into two tiny round side buns with two short thin red ribbons. She wears a very simple ragged ochre-yellow cross-collar hemp tunic with frayed short sleeves and a weathered indigo cloth waist sash. Cinematic extreme close up seen in three-quarter profile facing UP to the RIGHT with irresistible curious expression, eyes reflecting a world of sunshine and lips barely parted in the middle of an innocent question. Hair ribbons fluttering in a strong golden cross-light. Her head takes up the LEFT 58 percent, centered in height. A sliver of the aged man's indigo shoulder very out of focus intrudes at the extreme right. Beyond, waist-high waves of glowing golden millet and a blue horizon in exquisite soft-focus creamy bokeh. Camera level with her eyes.

### glory.png

The greatest wide establishing shot of an ancient Chinese myth. The mountains have been moved and a world of daylight has opened. A breathtaking high aerial wide shot soaring along a luminous, very long straight pale road across newly-open land that extends from the bottom center toward the hazy far horizon, one single narrow silver ribbon passing through a wide valley flanked by endless beautifully intricate golden wheat fields and green groves. A winding molten silver river meanders on the left, a low arched stone bridge. Tiny dark dots of villagers and heavily-laden carts along that road. A tiny hamlet of ancient rough brown thatch homes among peaceful trees on the right, blue wisps of cooking smoke. Pine boughs in extreme lower corner. No peaks blocking the view, far blue rolling hills ONLY on the distant horizon at the upper third. Vivid teal and molten gold billowing luminous clouds open in the middle, majestic sunbeams sweeping the valley from a radiant warm blazing late sun a little left of center 23% down. Emotionally overwhelming scale, the size of an entire country. No birds. No asphalt, no modern grid or poles, no cars or towers.

### point.png

Low angle, touching medium wide view with a clear, visually readable storytelling gesture. A tender elderly Chinese villager in his seventies, deeply weathered sun-browned face with smile lines, kindly dark eyes, silver eyebrows, white hair tied into a small high topknot with a thin red cord, short wispy white beard and moustache, dressed in a frayed indigo blue hemp tunic with a modest faded red scarf. Standing at right, smiling, bending at the waist a little and clearly pointing with an outstretched right index finger DOWN to the rough slate stones paving the country road right at their feet. At left his small granddaughter stands looking DOWN at that exact spot. A seven year old rural Chinese girl, round little face and warm sunburnt cheeks smudged with a little mud, bright brown eyes, straight wispy bangs, black hair tied into two tiny round side buns with two short thin red ribbons. She wears a very simple ragged ochre-yellow cross-collar hemp tunic with frayed short sleeves and a weathered indigo cloth waist sash. Both figures together near center, framed full length, visible from head to sandals, facing one another. Windy summer, wide treeless open golden wheat fields stretching to the distant flat horizon beneath a luminous sky of pale blue. A few tall stalks in extreme foreground going out of focus. Gentle strong golden backlight outlining them. No other people or mountains. The road is broad and level and made of irregular flat blue-grey stones fitted together, detailed in foreground.

### paving.png

Intimate poetic macro from the ground. One tiny child's foot in a simple ancient braided straw sandal, pointed right, beneath the hem of a cropped ochre hemp trouser leg. A single tiny vermilion thread around the child's ankle. The little foot is resting on a rough dark grey flat paving stone with tiny golden mineral veins in a broad flat road paved with irregular weathered slate flagstones fitted together. Low camera, a slanting shaft of warm orange sunlight rakes across this surface. A few tiny blue wildflowers and blades of bright grass spring from gaps between the stones in the lower left. A glowing low sun and a sea of golden wheat are far behind the foot, totally out of focus. Lens flares, dust motes. The joyous reverse of a foot on a dangerous mountain road in a rainstorm. No other human figures or body parts. No steps. No mountains. Dry. Cinematic macro insert.

### road.png

The market travellers return in glorious daylight. Warm eye-height long-lens medium-wide cinematic portrait of a tired but happy farmer carrying a long bamboo shoulder pole laden with two goods-filled woven baskets, walking towards camera along a broad level pale flagstone road between fields of amber millet in a fresh breeze, towards home. A kind young Chinese farmer of 33 with deep bronze suntanned skin, a little stubble, his black hair bound up under a wide weathered woven conical straw hat with chin cord, simple worn faded indigo hemp tunic with beige patches at the shoulders and rolled sleeves. Framed approximately from knees, his smiling face one-third from right, simple green onions protruding from one basket and vivid red persimmons in the other. Behind him a winding file of tiny ancient villagers in straw hats with shoulder poles and one ox-cart trailing back to a lush hazy flat blue horizon, all out of focus. Strong amber sunlight, late afternoon with a vivid blue sky high clouds and trees arching above. No mountains. No modern road, no wheels in foreground.

### yard.png

The view from inside a dark thatched village house looking through an open doorway at a warm homecoming, lit by radiant sunlight still high above the trees. WIDE shot in the courtyard. Tiny seven year old girl sprinting away from camera in a moment of pure joy, arms wide open, both feet visible. She is close to camera lower left of center, entirely from behind. A seven year old rural Chinese girl, round little face and warm sunburnt cheeks smudged with a little mud, bright brown eyes, straight wispy bangs, black hair tied into two tiny round side buns with two short thin red ribbons. She wears a very simple ragged ochre-yellow cross-collar hemp tunic with frayed short sleeves and a weathered indigo cloth waist sash. Her father far beyond her at the gate, having put down his two full woven baskets at his side, bends low, opens his arms to catch her. A kind young Chinese farmer of 33 with deep bronze suntanned skin, a little stubble, his black hair bound up under a wide weathered woven conical straw hat with chin cord, simple worn faded indigo hemp tunic with beige patches at the shoulders and rolled sleeves. Only two people. Strong graphic storytelling. Earth walls capped in thatch, an old spreading persimmon tree with red fruit up on the left, long shadows of its leaves on the packed earth, golden dust motes, chickens aside. A flat field extends into distance behind father. The rimlight flooding this scene is spectacular. No lamps. No mountains. No furniture in the center.

### joy.png

An unforgettable ecstatic homecoming. Emotional extreme close-up of a smiling young Chinese peasant father lifting his daughter in a warm embrace outdoors. A kind young Chinese farmer of 33 with deep bronze suntanned skin, a little stubble, his black hair bound up under a wide weathered woven conical straw hat with chin cord, simple worn faded indigo hemp tunic with beige patches at the shoulders and rolled sleeves. The father at the left of image facing RIGHT in profile, looking up toward her with eyes almost closed, cheek very close to her cheek. A seven year old rural Chinese girl, round little face and warm sunburnt cheeks smudged with a little mud, bright brown eyes, straight wispy bangs, black hair tied into two tiny round side buns with two short thin red ribbons. She wears a very simple ragged ochre-yellow cross-collar hemp tunic with frayed short sleeves and a weathered indigo cloth waist sash. On the right, both her little arms hugging him tightly around his shoulders, her head HIGHER than his, her face toward the viewer, laughing in sheer delight, eyes squinted, mud on her nose and cheeks. Show both faces beautifully and in focus in the center. The low warm afternoon sun on upper right illuminates them with a brilliant halo of gold from behind, an old persimmon tree and thatch soft bokeh far behind them. Cropped close, no other people or visible hands. Extremely intimate and warm, no tears. Cinematic depth of field.

### lamp.png

An intensely moving final still life inside a humble ancient Chinese peasant's thatched cottage. An old rustic wooden table in the foreground beneath a wide open window. On the table on the lower LEFT a single small UNLIT ancient shallow dark clay oil lamp with a cold black wick, no fire, no candle. TWO simple, humble, small, dark rough grey stones lie SIDE BY SIDE flat on the table near centre, one slightly bigger than the other, a small red piece of thread between them. In focus fine grain and long warm shadows of the objects. Beyond the table a wide OPEN rustic wood lattice window at center and right frames a breathtaking out-of-focus golden vista of a pale road through fields and a spreading old persimmon tree. A round sun is still over the tree tops, blue sky, wisps of luminous clouds. The light pouring in from outside fills the house with honey-gold, dancing dust motes. Shadowed timbers of the house frame the edges. 50mm cinematic close insert. The mood is the first homecoming while there is still light, finally the lamp need not be lit. NO people in frame. No mountains. No flame anywhere. No modern fixtures.

