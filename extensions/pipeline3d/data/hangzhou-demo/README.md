# 杭州地下管网演示数据

本目录提供三类管线、对应管点、可直接打开的 GeoLibre 工程和 hz-utility/1.0 字段标准。数据明确标为**模拟教学/演示数据**，不是实测、竣工或可用于施工的管网资料。横向网络来自生成器所读取的杭州区域种子 GeoJSON 连接关系，并在相邻节点间按约 100 米补密线顶点。补密只用于沿实际载入地形保持平滑埋深，不代表真实道路中心线。

## 直接打开

在桌面版选择「项目 → 文件…」，打开 hangzhou-underground-utilities.geolibre.json。工程预设 Cesium、杭州视角和地形开关，包含电力、给水、热力管线以及相应节点。插件将按每个线段顶点采样当前 Cesium 地形，把标准管线中心线放在地形高程减 burial_depth_m。若地形服务暂不可用，插件会提示对应要素回退为地面线。

## 标准字段

管线 GeoJSON 使用二维 WGS84 坐标，标高不再伪装成第三个坐标值。核心字段包括：

- schema_version 固定为 1.0
- feature_kind 为 pipe 或 node
- network_id、utility_type、status、owner、install_year
- 管线 pipe_id、start_node_id、end_node_id、outer_diameter_mm、burial_depth_m、position_reference、length_m
- 管点 node_id、node_type、node_position、position_reference、burial_depth_m
- vertical_reference 固定为 terrain-relative，埋深向下为正，管线位置固定以中心线解释

所有 start_node_id 和 end_node_id 都可在同一专业节点图层找到。检查井、工井、阀门、泵站和表具为地表可见管点；连接点使用地形高程减埋深定位。完整字段说明见 schema.json。

## 重新生成

字段规则以 JSON Schema Draft 2020-12 格式保存在 schema.json。运行生成器和下面的导入命令之前，应先将插件构建并安装到本地开发版：

在项目根目录运行：

    node --import tsx extensions/pipeline3d/data/hangzhou-demo/generate.mjs --source "E:/Fast/2026/GeoLibre/geolibre项目/管线"
    node extensions/pipeline3d/build.mjs --install
    npm run tauri:dev

生成器检查源线和节点的起终点对应关系，标准化埋深、外径、年份、权属和管材，并输出三份管线 GeoJSON、三份管点 GeoJSON 和可直接打开的 Cesium 工程。
