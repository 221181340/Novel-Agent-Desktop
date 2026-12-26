"use client";
import { AppDialog } from "../ui/AppDialog";
import styles from "./StudioTools.module.css";
export function InteractionHelp({ onClose }: { onClose: () => void }) {
  return <AppDialog title="快捷键与交互" onClose={onClose} style={{ maxWidth: 640 }}>
    <header className={styles.dialogHeader}><h2>快捷键与交互</h2><button type="button" onClick={onClose} aria-label="关闭快捷键说明">×</button></header>
    <div className={styles.body}><dl className={styles.form}>
      <div><dt>Ctrl+K</dt><dd>查找故事、当前章节、笔记与功能，Enter 打开。</dd></div>
      <div><dt>列表中的 ↑ ↓ / Home / End / 空格</dt><dd>移动到相邻或首尾项目，空格只读预览。输入框和中文输入法组词期间不接管这些按键。</dd></div>
      <div><dt>Esc / Tab / Shift+Tab</dt><dd>关闭当前弹窗并返回入口；弹窗内循环移动焦点。未保存内容会先提示。</dd></div>
      <div><dt>正文选区</dt><dd>复制、批注、收集片段、固定参考或准备局部修订；准备修订不会自动调用模型。</dd></div>
      <div><dt>剧情画布</dt><dd>Enter 选中节点，方向键移动；点击“保存画布”后才会写入结构草案。</dd></div>
    </dl><p className={styles.hint}>打开正文后，展开“资料与审稿工具”：在“资料与对照”查看并固定资料，在“结构草案”打开索引卡和剧情画布。</p></div>
  </AppDialog>;
}
