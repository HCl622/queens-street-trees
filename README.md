# 这个街区种了什么树？

纽约皇后区行道树树种集中度交互地图。社区按最常见树种的占比设色，点击地图或使用下拉框可以查看并比较两地。

## 数据和口径

- [NYC Parks 2015 Street Tree Census](https://data.cityofnewyork.us/Environment/2015-Street-Tree-Census-Tree-Data/uvpi-gqnh/about_data)。Socrata API 数据集 uvpi-gqnh，筛选 borough 为 Queens 后按 tree_id 升序分页。下载字段为 tree_id、status、spc_latin、spc_common、nta、nta_name、latitude、longitude、created_at。
- [NYC Department of City Planning 2010 NTA](https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/NYC_Neighborhood_Tabulation_Areas_2010/FeatureServer/0)。取 BoroCode=4，以 EPSG:4326 导出 GeoJSON。
- 以普查表自带的 NTA 代码关联边界。排除非存活记录、无法匹配的 NTA、机场及公园墓地等特殊统计区（QN98/QN99）、缺少学名的记录。按学名计数；最高频树种株数除以该社区有效株数。有效记录少于 30 株时不作分级。
- 五档阈值为 13%、14%、16%、19%，取 56 个纳入分级社区的五分位数并四舍五入为整数百分比。特殊统计区及有效记录不足的区域统一用灰色。图面显示的是普查时的行道树构成。
- data/summary.json 保存纳入、排除及社区统计，data/queens.geojson 保存专题图层。

## 运行和复现

1. 运行 python -m http.server 8000，在浏览器打开 http://localhost:8000。
2. 给 config.js 中的 MAPTILER_KEY 设置专用浏览器 Key。在 MapTiler Cloud 的 Allowed HTTP origins 加入部署域名 HCl622.github.io。本地测试可临时加入 localhost。
3. 更新数据时，将下载的普查 CSV 和边界 GeoJSON 交给 python prepare_data.py queens-census.csv queens-nta2010.geojson data。
4. GitHub Pages 选择 GitHub Actions。仓库 Actions secret 使用 MAPTILER_BROWSER_KEY。构建时将它写入部署产物，公开网页可读取此浏览器 Key。

制图引擎为 MapTiler SDK JS。首次部署前核实在线底图加载、两社区联动和窄屏布局。
