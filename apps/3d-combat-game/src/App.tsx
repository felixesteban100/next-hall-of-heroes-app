import { useState } from "react";
import GameCanvas from "./game/GameCanvas";

const roster = [
  { id: 1, name: "VANGUARD", role: "STRIKER", side: "A", hp: 920, maxHp: 1000, color: "blue", status: "READY" },
  { id: 2, name: "AEGIS", role: "GUARDIAN", side: "A", hp: 780, maxHp: 900, color: "blue", status: "PROTECT" },
  { id: 3, name: "TITAN", role: "TANK", side: "A", hp: 1200, maxHp: 1200, color: "blue", status: "READY" },
  { id: 4, name: "WRAITH", role: "CONTROL", side: "B", hp: 650, maxHp: 850, color: "red", status: "STUNNED" },
  { id: 5, name: "OVERLORD", role: "STRIKER", side: "B", hp: 990, maxHp: 1100, color: "red", status: "READY" },
  { id: 6, name: "DREADNOUGHT", role: "TANK", side: "B", hp: 1100, maxHp: 1100, color: "red", status: "READY" },
];

export default function App() {
  const [selected, setSelected] = useState(1);
  const [log, setLog] = useState(["BATTLE SYSTEM ONLINE", "PLAYER PHASE // ROUND 1", "Select an ally to prepare an action."]);
  const active = roster.find((fighter) => fighter.id === selected)!;
  const addLog = (message: string) => setLog((items) => [message, ...items].slice(0, 8));

  return (
    <main className="game-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">H</span><div><strong>HEROES</strong><small>TACTICAL COMBAT NETWORK</small></div></div>
        <div className="round-chip"><span>ROUND</span><strong>01</strong><i />PLAYER PHASE</div>
        <button className="menu-button" onClick={() => addLog("SETTINGS // PROTOTYPE BUILD")}>☰ <span>MENU</span></button>
      </header>

      <section className="team-overview">
        <div className="team-heading allies"><span>TEAM A // ALLIES</span><strong>3 ACTIVE</strong></div>
        <div className="team-meter"><div className="meter-blue" /><div className="meter-red" /></div>
        <div className="team-heading enemies"><strong>3 ACTIVE</strong><span>TEAM B // HOSTILES</span></div>
        <div className="roster-strip">
          {roster.map((fighter) => <button key={fighter.id} className={`roster-unit ${fighter.color} ${selected === fighter.id ? "chosen" : ""}`} onClick={() => { setSelected(fighter.id); addLog(`${fighter.name} SELECTED`); }}><b>{fighter.name.slice(0, 1)}</b><span>{fighter.name}</span><small>{fighter.status}</small></button>)}
        </div>
      </section>

      <section className="battle-layout">
        <div className="battlefield-wrap"><div className="battlefield-label"><span>COMBAT ZONE // SECTOR 07</span><span>TACTICAL GRID ACTIVE</span></div><GameCanvas selectedId={selected} onSelect={(id) => { setSelected(id); const fighter = roster.find((item) => item.id === id); if (fighter) addLog(`${fighter.name} TARGETED`); }} /></div>
        <aside className="combat-log"><div className="panel-title"><span>COMBAT LOG</span><i>LIVE</i></div>{log.map((entry, index) => <p key={`${entry}-${index}`}><b>{String(log.length - index).padStart(2, "0")}</b>{entry}</p>)}<div className="log-footer">SYSTEM // EVENT STREAM</div></aside>
      </section>

      <footer className="command-dock">
        <div className="selected-card"><div className="fighter-emblem">{active.name.slice(0, 1)}</div><div><small>SELECTED OPERATIVE</small><strong>{active.name}</strong><span>{active.role} · {active.hp}/{active.maxHp} HP</span></div></div>
        <div className="action-group"><button onClick={() => addLog(`${active.name} // BASIC ATTACK SELECTED`)}><b>⚔</b><span>BASIC ATTACK</span></button><button onClick={() => addLog(`${active.name} // DEFEND`)}><b>⬡</b><span>DEFEND</span></button><button onClick={() => addLog(`${active.name} // ROW CHANGE`)}><b>⇄</b><span>SWAP ROW</span></button><button onClick={() => addLog(`${active.name} // PROTECT ALLY`)}><b>◈</b><span>PROTECT</span></button></div>
        <div className="power-group"><button onClick={() => addLog("POWER // NOVA BURST · COST 3")}>NOVA BURST<small>OFFENSIVE · COST 3</small></button><button onClick={() => addLog("POWER // AEGIS FIELD · COST 3")}>AEGIS FIELD<small>DEFENSIVE · COST 3</small></button><button onClick={() => addLog("POWER // OVERCHARGE · COST 3")}>OVERCHARGE<small>UTILITY · COST 3</small></button></div>
        <button className="pass-button" onClick={() => addLog("PLAYER PHASE PASSED")}>PASS TURN <span>→</span></button>
      </footer>
      <div className="build-stamp">3D COMBAT PROTOTYPE <span>•</span> PLACEHOLDER ASSETS <span>•</span> GAMEPLAY NOT YET CONNECTED</div>
    </main>
  );
}
