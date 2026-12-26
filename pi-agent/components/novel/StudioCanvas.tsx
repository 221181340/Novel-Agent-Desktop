"use client";
import { useEffect, useState } from "react";
import { ReactFlow, Controls, Background, applyNodeChanges, applyEdgeChanges, type Node, type Edge } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { StudioData } from "@/lib/novel/studio-types";
import styles from "./StudioTools.module.css";
const kinds = { character: "人物", event: "事件", foreshadow: "伏笔", chapter: "章节" };
export default function StudioCanvas({ data, busy, save, onDirty }: { data: StudioData; busy: boolean; save: (data: StudioData) => Promise<boolean>; onDirty: (dirty: boolean) => void }) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setNodes(data.nodes.map(n => ({ id: n.id, position: { x: n.x, y: n.y }, data: { label: kinds[n.kind] + " · " + n.label }, ariaLabel: kinds[n.kind] + " " + n.label, style: { background: "var(--bg)", color: "var(--text)", borderColor: "var(--border)", fontSize: 13 } }))); setEdges(data.edges.map(e => ({ ...e, animated: false }))); setDirty(false); }, [data.nodes, data.edges]);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const persist = async () => {
    if (await save({ ...data, nodes: data.nodes.map(n => { const position = nodes.find(v => v.id === n.id)?.position; return position ? { ...n, x: position.x, y: position.y } : n; }),
      edges: edges.map(e => ({ id: e.id, source: e.source, target: e.target, label: typeof e.label === "string" ? e.label : "" })) })) setDirty(false);
  };
  return <><div className={styles.board} aria-label="剧情节点画布">
    <ReactFlow nodes={nodes} edges={edges} nodesDraggable={!busy} nodesConnectable={!busy} nodesFocusable edgesFocusable deleteKeyCode={null} fitView minZoom={.25} maxZoom={2}
      onNodesChange={changes => { setNodes(current => applyNodeChanges(changes, current)); if (changes.some(change => change.type === "position" && change.position)) setDirty(true); }}
      onEdgesChange={changes => setEdges(current => applyEdgeChanges(changes, current))}
      onConnect={connection => { if (!connection.source || !connection.target || edges.length >= 600) return; setEdges(current => [...current, { id: crypto.randomUUID(), source: connection.source, target: connection.target, label: "待填写关系" }]); setDirty(true); }}
      ariaLabelConfig={{ "node.a11yDescription.default": "Enter 或空格选择，方向键移动，Escape 取消选择。修改后点击保存画布。", "node.a11yDescription.keyboardDisabled": "Enter 或空格选择节点。", "edge.a11yDescription.default": "Enter 或空格选择连线，Escape 取消选择。",
        "node.a11yDescription.ariaLiveMessage": ({ x, y }) => "节点位置：" + Math.round(x) + "，" + Math.round(y),
        "controls.ariaLabel": "画布缩放", "controls.zoomIn.ariaLabel": "放大画布", "controls.zoomOut.ariaLabel": "缩小画布", "controls.fitView.ariaLabel": "显示全部节点", "controls.interactive.ariaLabel": "锁定画布", "handle.ariaLabel": "连接节点" }}>
      <Background color="var(--border)" gap={24} /><Controls showInteractive={false} />
    </ReactFlow>
    </div><div className={styles.toolbar}><span>{dirty ? "画布位置或连线尚未保存" : "画布已与保存资料同步"}</span><button type="button" disabled={!dirty || busy} onClick={() => void persist()}>保存画布</button></div></>;
}
