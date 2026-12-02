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
- 已确认管线第三坐标为 WGS84 椭球高（米），且 `properties.diameter_mm` 或 `properties.diameter` 为外径（毫米）时，可在导入前勾选相应声明。缺少有效 Z 或外径的管线显示为线要素，管点始终按平面位置贴地显示。带埋深的数据请保持默认，原始 Z 仍会随项目保存。地表以下的管体仍受地形遮挡。
- 管线进入左侧图层面板。保存并重开工程文件时，工程内嵌的坐标、属性和高程声明可供插件重建图形。重开后可手动展开插件面板。
- 通用字段映射、属性筛选、统计和工程分析属于后续阶段。
