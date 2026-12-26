<div align="center">

<img src="./assets/icon-mark.png" alt="厦课图标" width="100">

# 厦课

### XMUCommute

把厦门大学分散的功能，装进一个好看的 App 里。

### 从 [GitHub Releases](https://github.com/Lormited/xmuc/releases/latest) 下载

[![Latest release](https://img.shields.io/github/v/release/Lormited/xmuc?label=release)](https://github.com/Lormited/xmuc/releases)
[![Platform](https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white)](#下载)

## 功能与计划

<div align="left">

### 功能

- 聚合功能首页（今日课程、作业、签到）。
- **课表。**
- 全部签到方式。
- **多账号切换。**
- **历史签到记录。**
- 课程列表、课程详情、课群跳转。
- 作业列表、作业详情。
- **考试安排。**
- 课前/签到/考试通知提醒，支持上岛。

### 后续计划

- 成绩查询。
- 选课通知。
- 课程章节、课件与学习进度，重新设计学习页ui。
- 接入选课系统。
- 活动室预约。
- 图书馆座位预约。
- 体育场馆查询、预约与取消。
- ui风格优化。
- 还有更多......（向厦课提issue吧！）

</div>

## 截图

<table>
  <tr>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/today-rounded.png" alt="今日" width="180">
      <br><strong>今日</strong>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/schedule-rounded.png" alt="课表" width="180">
      <br><strong>课表</strong>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/numeric-attendance-rounded.png" alt="数字签到" width="180">
      <br><strong>数字签到</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/courses-rounded.png" alt="课程" width="180">
      <br><strong>课程</strong>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/exams-rounded.png" alt="考试安排" width="180">
      <br><strong>考试安排</strong>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/history-attendance-rounded.png" alt="历史签到" width="180">
      <br><strong>历史签到</strong>
    </td>

  </tr>
</table>

## 文件结构

<div align="left">

```text
xmuc/
├── app/                       # Expo Router 页面与路由
├── src/                       # 学校请求、数据整理、状态和 UI
├── modules/
│   ├── school-reminder-job/   # 后台签到任务与原生通知
│   └── version-update/        # APK 下载、安装与更新
├── tests/                     # 业务自检和回归测试
├── app.config.ts              # 包名、版本和构建变体
├── package.json
└── pnpm-lock.yaml
```

</div>

## 致谢与许可

感谢 [虾大助手](https://github.com/democard/xmu_assistant) 和 [厦大课表](https://github.com/ArrogHie/XMUTimeTabel)
对厦课开发上的帮助

感谢 Lizii 设计的早期 App 图标

本项目采用 [Apache-2.0](/LICENSE) 许可。

</div>
