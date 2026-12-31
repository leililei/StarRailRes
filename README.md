# StarRailRes

Honkai: Star Rail game resources.

崩坏：星穹铁道游戏资源。

## Overview

Index files structure:

索引文件目录如下：

```text
StarRailRes
└─ index_new
   └─ [language]
      ├─ paths.json                     # path / 命途
      ├─ elements.json                  # element / 元素
      ├─ properties.json                # property / 属性
      ├─ characters.json                # character basic info / 角色基本信息
      ├─ character_ranks.json           # character rank / 角色星魂
      ├─ character_skills.json          # character skill / 角色技能
      ├─ character_skill_trees.json     # character skill tree / 角色行迹
      ├─ character_promotions.json      # character promotion and level / 角色晋阶与等级
      ├─ light_cones.json               # light cone / 光锥基本信息
      ├─ light_cone_ranks.json          # light cone rank / 光锥叠影
      ├─ light_cone_promotions.json     # light cone promotion and level / 光锥晋阶与等级
      ├─ relics.json                    # relic basic info / 遗器基本信息
      ├─ relic_sets.json                # relic set / 遗器套装信息
      ├─ relic_main_affixs.json         # relic main affix / 遗器主词条组
      ├─ relic_sub_affixs.json          # relic sub affix / 遗器副词条组
      └─ items.json                     # material / 材料
```

The file structure of this project is as follows:

这个项目的文件结构如下：

```text
StarRailRes
├─ icon         # icon folder / 图标素材目录
├─ image        # image folder / 图片素材目录
├─ guide        # guide image folder / 教程图片目录
├─ index_new    # index files folder / 索引目录
└─ index_min    # compressed index files folder / 压缩索引目录
```

## Links

Game data source: [Dimbreath/StarRailData](https://github.com/Dimbreath/StarRailData)

## 发布索引

根目录的 `_anime_archive.manifest.json` 是给 GitHub Pages 聚合站读取的元数据入口；`_anime_archive/<category>/_index.json` 是分片摘要，`_anime_archive/<category>/<id>.json` 是逐条详情。当前发布两个分类：

| 分类 | 分片摘要 | 逐条详情 | 条数 |
| --- | --- | --- | --- |
| 角色 | `_anime_archive/character/_index.json` | `_anime_archive/character/<id>.json` | 101 |
| 光锥 | `_anime_archive/light_cone/_index.json` | `_anime_archive/light_cone/<id>.json` | 174 |

分片由仓库内已有的索引文件生成，不依赖仓库外的临时文件：

- 角色：`index_min/<语言>/characters.json` + `image/character_portrait/<id>.png`（立绘）
  + `icon/character/<id>.png`（缩略图）
- 光锥：`index_min/<语言>/light_cones.json` + `image/light_cone_portrait/<id>.png`（立绘）
  + `icon/light_cone/<id>.png`（缩略图）

`image` 资源的结构如下：

```json
"asset": {
  "type": "image",
  "uri": "image/character_portrait/1001.png",
  "thumbnail_uri": "icon/character/1001.png"
}
```

`uri` 是立绘大图，`thumbnail_uri` 是缩略图。`image/character_preview/`、
`image/light_cone_preview/`、`icon/avatar/` 等目录仍然保留在仓库里，但当前不写入分片。

`name_i18n` 会读取 `index_min/` 下的全部语言目录，当前有 13 个：`cht、cn、de、en、es、fr、
id、jp、kr、pt、ru、th、vi`，输出时转换成对应的 BCP 47 语言标签：

| 目录 | 标签 | 说明 |
| --- | --- | --- |
| `cn` | `zh-CN` | 简体中文 |
| `cht` | `zh-TW` | 繁体中文（用词为台湾腔：網路、裡面、品質、專案） |
| `jp` | `ja-JP` | 目录名不是 ISO 639-1 代码，日语应为 `ja` |
| `kr` | `ko-KR` | 目录名不是 ISO 639-1 代码，韩语应为 `ko` |
| `pt` | `pt-BR` | 巴西葡萄牙语（tela、usuário、você；没有 ecrã、utilizador） |
| `es` | `es-419` | 拉美西班牙语（没有 vosotros、coger；用 frijol、computadora、celular） |
| 其余 | 同名加地区 | `de-DE`、`en-US`、`fr-FR`、`id-ID`、`ru-RU`、`th-TH`、`vi-VN` |

标签取的是仓库里实际文本的变体，而不是目录名的字面意思，所以 `pt` 不是 `pt-PT`、
`es` 不是 `es-ES`。以后新增语言目录会被脚本自动发现。`index_new/` 与 `index_min/`
内容相同，只是后者去掉了空白，脚本读取的是 `index_min/`。

生成脚本为 `_anime_archive.build.mjs`，需要 Node.js（已在 Node.js 26 上验证）。修改索引
或增删立绘后，在仓库根目录运行：

```powershell
node _anime_archive.build.mjs
node _anime_archive.build.mjs --check
```

第一条命令更新元数据、分片与逐条详情；`--check` 只校验文件是否最新，不写入，可用于 CI。
`_anime_archive.manifest.json` 声明 `locales`、`base_uri`，每个分片带有 `category`、`category_name_i18n`，条目摘要带 `attributes`；分片与条目固定从 `_anime_archive/` 下按约定路径加载。
根目录的 `.nojekyll` 让 GitHub Pages 原样发布这些静态文件。
