# 《愚公移山》美术资源

标题四字使用 Ma Shan Zheng 字型子集，作者及授权见 public/OFL.txt。游戏在客户端生成可编辑山体、植被、角色与工具，并在岩面上布置实景扫描模型。游玩时的声音由 Web Audio 实时合成。标题背景由内置 ImageGen 生成。场景模型、贴图、环境光和字体均随游戏加载，无需访问外部网站。

原山对照画面 public/summit.jpg 来自游戏本身的 WebGL 渲染。Three.js 与 ws 的授权文本随包提供。

## 序章《第一块石头》

[开场影片](public/prologue.mp4)采用 1920 × 864 宽银幕画幅，每秒 24 帧，共 48 秒。片头封面取自影片，另附[含音效的中文字幕](public/prologue.vtt)。片尾引文出自《列子·汤问》。

十幅[关键画面](PROLOGUE.md)由内置 ImageGen 生成。用 Depth Anything V2 Small 估计景深层次，再用 Metal 重建场景，渲染镜头运动、体积雾、雨、灯光和片名。飞鹤与木铲破土镜头由程序建模和动画生成，地面、铲身使用游戏已有的岩土和木纹材质。

原创配乐与拟音离线合成，中文旁白采用本地 Qwen3-TTS CustomVoice 的内置男声，经剪辑后混为 48 kHz 立体声。播放无需模型、语音服务或额外插件。

## 山志八篇

[四处地点的八段短片](CHAPTERS.md)沿用序章画幅和声音设计。听泉洞、悬钟栈道、倒悬天井和祭天台各有独立配乐、中文旁白与特写动画。分镜、原画提示词和影片索引见上方链接。

## 终章《天还亮着》

[终章影片](public/finale.mp4)沿用序章的 1920 × 864 画幅和每秒 24 帧的节奏，另有[中文字幕与声音描述](public/finale.vtt)。开头重现序章里的山谷和捧石的孩子。十一幅新绘景由内置 ImageGen 生成。独立渲染落石、开山和群鹤，配乐重新编排序章主题。详见[镜头与制作记录](FINALE.md)。

## public/mountain.jpg

Use case: stylized-concept. A single original AAA Chinese mythological exploration videogame title-screen background landscape painting in ultra-wide 16:9, full bleed, no UI, no text or letters. Hand-painted cinematic realism, monumental and tactile, fine sharp details and lyrical atmospheric perspective. The story of Yu Gong who moves mountains. Composition designed with an asymmetrical focus: the right two thirds contain a staggeringly huge, almost vertical Chinese mountain of beautiful layered fractured granite soaring through cloud waterfalls, top rim and crenellated peaks catching warm apricot gold dawn, bonsai pines precariously clinging, tiny ancient Chinese wooden temple on a high shoulder, threadlike waterfall, ancient wooden walkways and a delicate rope bridge next to a deep shadowed circular mysterious ancient stone arch with a few lanterns in the side of the mountain. Farther mountains melting into bluish jade and silvery mist. At bottom right of center, near 65% across the width and 80% down, a single small but clear back-facing ancient Chinese elderly laborer with a woven conical straw hat, simple weathered muted deep blue clothes and windblown vermilion red sash, holding a long handled metal shovel with a broad square blade over his shoulder, gazing UP at the towering peak from a foreground rocky outcrop, dwarfed by it. His shovel and hat are readable against luminous mist. Dramatic clouds of white fog flow through deep valley behind his silhouette. Golden backlight and sun rays from upper center in the gap. Two white cranes glide in middle distance. The leftmost 35% of canvas must be mostly quiet darker deep ink-petrol blue shadow in the foreground, pine boughs framing the top left, hazy shadow mountains below, naturally dark negative space across the whole left third to be used for overlay later. No flat black areas. A few tiny warm orange autumn leaves. Extraordinary awe and solitude. Sophisticated muted colors: deep dark blue-green shadow, blue-grey stone, ochre grass, bright warm ivory sky, sparse vermilion accents. Do not include text, watermarks, graphic elements, lettering, calligraphy, or borders.

## public/materials/

下列摄影测量材质与全景环境来自 [Poly Haven](https://polyhaven.com/)，以 [CC0](https://polyhaven.com/en/license) 发布。随包提供的 JPEG 经调整分辨率或压缩。带有 -normal 后缀的文件为 OpenGL 法线贴图，-arm 文件依次存储环境光遮蔽、粗糙度和金属度。

| 文件前缀 | 用途 | 来源 |
|---|---|---|
| cliff | 岩壁、切面与微小裂隙 | [Rock Face 03](https://polyhaven.com/a/rock_face_03) |
| moss | 苔藓与风化岩表 | [Mossy Rock](https://polyhaven.com/a/mossy_rock) |
| earth | 山脚林地 | [Forest Ground 04](https://polyhaven.com/a/forest_ground_04) |
| wood | 旧木梁、栈道与水轮 | [Weathered Brown Planks](https://polyhaven.com/a/weathered_brown_planks) |
| stone | 遗迹石料 | [Concrete Wall 005](https://polyhaven.com/a/concrete_wall_005) |
| sky.hdr、clouds.jpg | 反射、环境光、云层 | [Sunset in the Chalk Quarry](https://polyhaven.com/a/sunset_in_the_chalk_quarry) |

## 电影级与极致

新增资源同样遵循 [Poly Haven 的 CC0 授权](https://polyhaven.com/license)。三组岩石模型均以 GLB 包含三级网格和 2K 贴图。崖壁模型边缘向山体内收，随形变调整法线。工具和树木使用本地贴图，形状由游戏建模。

| 目录 | 用途 | 来源 |
|---|---|---|
| [geology](public/materials/geology/CC0.txt) | 断崖、岩层与散石 | [Mountainside](https://polyhaven.com/a/mountainside)、[Coastal Cliff 02](https://polyhaven.com/a/coastal_cliff_02)、[Boulder 01](https://polyhaven.com/a/boulder_01) |
| geology | 岩壁 4K 颜色、法线、表面属性与高度 | [Cliff Side](https://polyhaven.com/a/cliff_side) |
| [conifer](public/materials/conifer/SOURCES.txt) | 松树皮、针叶与枝梢 | [Pine Bark](https://polyhaven.com/a/pine_bark)、[Fir Tree 01](https://polyhaven.com/a/fir_tree_01) |
| [tools](public/materials/tools/CC0.txt) | 手套、木铲和包铁 | [Brown Leather](https://polyhaven.com/a/brown_leather)、[Rough Wood](https://polyhaven.com/a/rough_wood)、[Metal Plate 02](https://polyhaven.com/a/metal_plate_02) |
