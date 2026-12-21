# Pipeline 3D

在 GeoLibre 的 Cesium 主地图里导入、查看和保存管线。插件通过宿主公开接口加载，复用宿主的 Cesium 实例。

## 本地启动

在已安装仓库依赖的 GeoLibre 根目录执行：

```powershell
node extensions/pipeline3d/build.mjs --install
npm run dev
```

构建产物写入 `apps/geolibre-desktop/public/plugins/geolibre-pipeline3d/`。已运行的开发服务器需要重启，才能扫描到插件清单。选择「视图 → 渲染引擎 → Cesium」，展开右侧「管线三维分析」。在保存了插件启用状态的老工程里，可以通过插件管理启用 Pipeline 3D。

省略 `--install` 时，生成可供外部插件加载的目录 `extensions/pipeline3d/dist/geolibre-pipeline3d/`。若要从 ZIP 安装，请将该目录内的 `plugin.json` 和 `dist/` 放在压缩包根目录。

## 输入与保存

- 导入 WGS84 经纬度 GeoJSON，支持 `FeatureCollection` 下的 `LineString`、`MultiLineString` 和 `Point`，兼容顶层旧式 `crs` 中的 `EPSG:4326` 或 `CRS84` 声明。颜色优先读取 `properties.pipe_type`，兼容 `properties.type`。单击管线或管点可查看源属性。
- 选择文件后，在「管线显示方式」中指定「二维平面」或「三维管体」，再点「导入数据」。已导入的数据可从「已导入管线图层」选择并修改。两个图层可以在同一 Cesium 三维场景中分别显示为平面线和立体管体。管点按平面位置贴地显示。
- 三维设置可选择坐标第三维或属性字段作为 Z，并指定椭球高、正埋深或负埋深，以及 Z 对应中心线、管顶还是管底。埋深模式需要输入米制地面椭球高，或选择存有该高程的字段。管径可指定字段、单位和含义。内径需要补充壁厚，含义未知时可选「仅作显示直径」。缺少有效三维参数的管段以平面线显示。
- 勾选「开启地下视角」后，Cesium 三维相机可以穿过地表。「地面透明度」适用于整个 Cesium 地表，0% 为不透明，100% 为全透明。开关和透明度属于当前查看会话。
- 三维图层可点「近看管体」，从斜侧查看刚选中的管段或图层中的第一段管体，同时开启地下视角并将地面透明度提高到至少 85%。「显示管径倍率」可用 5×、20×、50× 放大渲染截面，原始管径和中心线高程仍按数据和字段设置计算。
- 管线进入左侧图层面板，原始坐标、属性和每个图层的显示设置随工程保存。重开后可以手动展开插件面板。
- 通用字段映射、属性筛选、统计和工程分析属于后续阶段。
- 杭州统一字段演示数据、地下地形采样和可直接打开的 Cesium 工程见 data/hangzhou-demo。
