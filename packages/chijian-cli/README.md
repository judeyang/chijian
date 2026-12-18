# chijian-cli

「尺间」（[chijian.judeyang.com](https://chijian.judeyang.com)）的官方命令行工具，支持人类或 AI Agent 通过命令实时远程绘制户型、摆放家具、检查碰撞与过道净距，并双向同步到浏览器画布。

## 免安装直接运行

```bash
# 接入网页端开启的实时房间
npx -y chijian-cli connect "https://chijian.judeyang.com/?room=<id>&token=<token>"

# 查看当前画布状态与四向净距体检
npx -y chijian-cli inspect
npx -y chijian-cli check --min-passage 60cm
```

## 或全局安装

```bash
npm install -g chijian-cli
chijian room create --empty
chijian rect 380cm 340cm --replace
chijian furniture add --preset bed-180 --x 190cm --y 105cm
chijian check
```

完整文档与在线画布：[https://chijian.judeyang.com](https://chijian.judeyang.com) · 源码仓库：[judeyang/chijian](https://github.com/judeyang/chijian)
