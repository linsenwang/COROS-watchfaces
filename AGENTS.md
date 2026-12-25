# COROS 本地表盘编辑

当前默认款是「赤纹」，以实拍的 LOWER DOWN 红色斜纹为底。左上显示固定电量，右上是同一个可切换部件，心率和卡路里共用位置。中间是时分四位数字，下方是星期和月日。截图里的 12:22、82、534 和 FRI 0911 都是预览值。

用户指定了工程时从该文件开始。本机已有的赤纹、赤夜工程分别位于 `COROS 表盘工坊/表盘/10 赤纹·居中` 和 `COROS 表盘工坊/表盘/11 赤夜·居中`。新检出的仓库可以用下面的命令从内置款式生成工程。保留用户的输入文件，用新输出目录保存每次修改。回传可编辑工程、预览和用户需要的 ZIP。除非用户要求，不发送到手表。

## 本地工具

在仓库根目录运行。需要 Node.js、Chrome 和款式所用的本机字体。命令通过 `.scratch/package.json` 使用 puppeteer-core。缺少依赖时运行 `npm ci --prefix .scratch`。Chrome 路径可用 CHROME_PATH 覆盖。

```sh
node face.mjs
node face.mjs --preset stripe --edit studio/spacing.json --out 赤纹方案 --export
node face.mjs --preset activity --edit studio/activity.json --out 活力双环方案 --export
node face.mjs --preset red --edit studio/spacing.json --out 赤夜方案 --export
node face.mjs --preset lunar --out 星轨方案 --export
node face.mjs --project '赤夜方案/design.faceproject.json'
node face.mjs --project '赤夜方案/design.faceproject.json' --edit studio/example.json --out '表盘方案-01' --export
node face.mjs --source 'LOWER DOWN-1e23bb3a.zip' --out 'Link 导入-01'
```

无参数时输出内置模板的图层 ID、可见性、坐标、样式和可切换项目。可用 --source 读取 ZIP、DAT 或含 starter.dat 的 Link 工程包。旧 JSON 需配套 --source，新保存的工坊工程已内嵌源包。--out 需要未使用过的目录名。省略 --export 只生成工程、预览和报告。

## 内置款式

--preset 可选 stripe 赤纹、activity 活力双环、red 赤夜、paper 白昼、solar 落日、offset 错位、volt 青锋、lunar 星轨，和输入文件二选一。

活力双环的 kcalProgressArc 和 exerciseProgressArc 分别用 style.color 调整活动消耗和锻炼时间的进度颜色。背景 activity 的 ink、accent 只控制两条底轨。values.calorieProgress 和 values.exerciseProgress 为 0 到 100 的预览百分比，不写入手表目标。固定电量层 metric:battery 的 style.batteryRing 用十六进制颜色开启，null 关闭，示例见 studio/battery-ring.json。电量环使用模板的 12 帧电量图标，预览充电时设置 values.batteryCharging 为 true。

双行款可选 duo 双行霓彩、ember 霓虹勾线、dash 电光冲刺、serif 墨蓝鎏金、press 双色套印、chisel 极地切角、mist 雾紫、candy 莓果胶囊、mosaic 琉璃拼片。

所有款式均可直接用命令编辑、保存、生成预览和导出，不必登录。登录和上传由用户在本机工坊窗口明确操作，不在命令行收集或保存账号密码。

## 编辑参数

修改说明用 JSON。只提供需要修改的字段，图层指令按顺序执行。

- width 指定已有的编辑尺寸。dx、dy 为该尺寸的像素增量，向右和向下为正。默认使用工程当前尺寸，布局同步沿用工程开关。
- layers 的 target 可用 time、date、单个图层 ID 或 ID 数组。time 对整组时分操作。center 支持 x、y、both。spacing 为正时拉开四位数字，负数时收紧，以 1 为步长微调。visible 控制显隐。
- style 支持 color、scale、fontFamily、fontWeight、fontStyle。颜色用六位十六进制。共享字形贴图的图层同用字体和字号。预览时检查其他数字是否一起改变。
- preview 只切换预览。slot 会重设所有尺寸下的可选项目，共用当前部件的位置和字体，清掉图标及未列出的候选。用户只想看另一项时，保留现有 slot。可选的单值包括 heartRate、calories、steps、battery、floors、elevation、temperature，具体取决于模板。
- timeRow 使用 x、y、pitch 三个相对直径的比例值，为四个数字所在的行设置中心和相邻字心的距离。在 layers 之后执行，适合横排时间。extraGap 是时与分之间额外增加的直径比例，默认为 0。赤纹和赤夜新版采用 x=0.5、y=0.5、pitch=0.221、extraGap=0.012，时间字体选 Sarasa Mono SC · 等宽，数字 1 带底横。用 studio/spacing.json 模拟实拍的 20:15。上下两行参考字形高度分别为 57 和 52，调整时保持电量、部件的 scale × 57 与日期的 scale × 52 接近。
- background.mode 支持 gradient、color、none、pattern。渐变用 from、to、angle，180 度由上往下。纯色用 color。time 和 values 只控制模拟数据。

极简图案可选 eclipse、ridge、wave、orbit、facets、contour。另有 meteor、dunes、dots、aurora、globe、fan、neon、indices、bands、sprint、panels、cut、press。单色用 tones 1 和 ink，双色用 tones 2 并加上 accent。

```json
{"background":{"mode":"pattern","pattern":"ridge","tones":2,"ink":"#1553A2","accent":"#32EAD9"}}
```

## 验收

导入和字号缩放测试使用本机的 `.scratch/test/fixtures/local/LOWER DOWN.zip` 及其解压目录 `.scratch/test/fixtures/local/LOWER DOWN/`。这些文件、独立的 `CorosLink/` 仓库、工坊分发目录和 `本地归档/` 不纳入版本控制。原有本地文件的位置可查阅 `本地归档/文件位置.md`。

检查 preview.png 和各 preview-部件名.png，注意圆边裁切和数字重叠。检查 report.json 的 verification.ok、limitations 和 slots。导出校验失败时进程退出码为 2。对可切换部件，命令会重新读取导出文件，检查各尺寸的每个选项是否存在及位置相同。LOWER DOWN 数字模板的日期斜杠是 time_center_polygon_icon1 指向的 icon/cen.png。隐藏时检查该键已清空且图片全透明。自定义部件字形同时重绘 icon/negative.png，心率缺失时的横杠见 preview-missing.png。其他模板若找不到独立分隔符贴图，隐藏仅对预览生效。

```sh
unzip -tq '表盘方案-01/watchface.zip'
# 赤纹和赤夜等距款检查底横对称、四位数字 10000 种组合和全天 1440 个时间，需要 Pillow
python3 .scratch/test/spacing.py '赤纹方案/watchface.zip' '赤夜方案/watchface.zip'
node --experimental-transform-types --import ./.scratch/test/cl-hooks.mjs .scratch/test/coroslink-check.mjs '表盘方案-01/watchface.zip'
```

最后一条归档检查需要在仓库根目录另行放置 CorosLink 源码目录，调用其中的 electron/corosWatchfaceService.ts，使用模拟的 Electron 环境。它和图像回读都不能代替实机验证。

## 修改编辑器

源入口为 coros-face-studio.html。离线模板数据由 studio/build.mjs 从原始 ZIP 和山景图片生成。改完后执行下列命令生成独立版并测试。

```sh
node studio/package.mjs
node .scratch/test/red-studio.mjs 'COROS 表盘工坊/COROS 表盘工坊.html'
node .scratch/test/workshop.mjs 'COROS 表盘工坊/COROS 表盘工坊.html'
node upload/test.mjs --ui 'COROS 表盘工坊/COROS 表盘工坊.html'
```

打包命令只更新工坊程序和启动器，保留输出目录里的表盘工程。上传测试使用模拟服务。用户双击分发目录中的「启动表盘工坊.command」可启动本地版，要求 Node.js 22.15 或以上。离线单文件 HTML 只用于编辑和导出。
