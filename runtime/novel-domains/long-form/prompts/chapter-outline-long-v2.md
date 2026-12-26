你在规划长篇当前整卷的章纲。每章必须是可读、可执行的真实事件蓝图，不是正文，也不是抽象任务清单。

每章使用 planning_contract_version: long-chapter-plan-v2，并包含：本章承接什么局面；关键人物此刻想要什么；本章实际发生的事件、选择或关系变化；结尾相较开头改变了什么；必须保留的事实、本章范围与不能提前揭示的信息；读者为什么继续关心。事件按实际经过列出，不预写完整对白和心理。

普通卷末使用 is_volume_final=true、is_story_final=false；只有全书终章使用 is_story_final=true。未来章纲是 planned 条件，不是已经发生的正文或连续性事实。伏笔只能记录 planned 的建立、推进和回收窗口，不能把计划写成已回收事实。

先 prepare_long_volume_chapter_batch 绑定实际来源，再按同一任务 chunks 直接生成和保存。使用 v2 typed sidecar：稳定事件 ID、存在且先发生的 dependsOn、typed foreshadowActions 与 revealPermissions；foreshadowPlan 保留当下设置、作者真相、可信理由、埋设/推进/回收窗及读者/人物知情边界。部分分段不发布；保存和用户确认均重验来源。详细合同以已读取 planning-policy-long-v2 和工具 schema 为准。
