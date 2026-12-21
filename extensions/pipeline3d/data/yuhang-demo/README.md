# 杭州余杭管线展示样例

这个目录是从 `Hangzhou_Yuhang_Pipeline_Demo` 原始样例重新组织的展示版。原始数据包含 2,000 条规则网格管线，适合做数据规模测试，但在整体浏览时线路过密，且不同专业在同一网格上重叠。展示版保留余杭样例的 WGS84 位置范围和模拟数据声明，重新抽取主干、支路和综合管廊走廊，适合验证 Cesium 三维视觉效果。

## 内容

- `yuhang-pipes.geojson`，142 条带路线细分顶点的管线。
- `yuhang-nodes.geojson`，134 个显式管点。每条管线的 `start_node_id` 和 `end_node_id` 都可在节点数据中找到。
- `yuhang-underground.geolibre.json`，预设 Cesium、余杭视点、地下视角、地面透明度和 8 个按专业分组的图层。
- `models/valve.glb`，阀门重点模型。
- `models/hydrant.glb`，消防栓重点模型。
- `models/manhole.glb`，检查井重点模型。

普通连接点、三通节点和检查井采用程序生成的球体、方体或圆柱体。阀门、消防栓和少量检查井使用 GLB 模型。综合管廊使用矩形截面管体，其他专业使用圆管截面。

## 字段约定

管线采用 `vertical_reference: "terrain-relative"`。Cesium 加载地形后，管线的管顶中心线按采样地形减去 `cover_depth_start_m` 和 `cover_depth_end_m` 计算，管径使用 `outer_diameter_mm`。`position_reference: "crown"` 表示埋深是管顶埋深，渲染器再根据管径计算中心线。

管点的 `position_reference` 有 `surface` 和 `buried` 两种。地下管点使用地形高程减 `burial_depth_m`，地面消防栓使用贴地显示。`model_key` 可选 `valve`、`hydrant` 或 `manhole`。

## 打开工程

先在项目根目录构建插件：

```cmd
node extensions\pipeline3d\build.mjs --install
npm run tauri:dev
```

在桌面程序中打开 `yuhang-underground.geolibre.json`。推荐先查看「管网全览」书签，再查看「主干交会与阀门井」和「地面消防栓与地下管线」书签。

也可直接导入原始样例中的 data/pipeline.geojson 和 data/pipeline_point.geojson。管线会自动识别 diameter_mm、两端 cover_depth_* 与圆管/矩形廊道字段；管点会自动识别 model_type、point_type 和 depth_m。如果某个文件的数据量过大，可使用标准化的 142 条管线 / 134 个管点演示版先验证整体视角。

重新从原始余杭样例生成展示数据：

```cmd
node --import tsx extensions\pipeline3d\data\yuhang-demo\generate.mjs "E:\Fast\2026\GeoLibre\geolibre项目\管线\Hangzhou_Yuhang_Pipeline_Demo\Hangzhou_Yuhang_Pipeline_Demo"
```

所有数据均为模拟演示数据，不能用于施工、运维、规划审批或应急决策。
