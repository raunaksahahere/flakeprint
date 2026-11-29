'use client';

﻿import { motion } from "framer-motion";
import { GitBranch, GitCommit, Terminal, Code2, CheckCircle2, XCircle } from "lucide-react";
import "./DeveloperDecor.css";

const snippets = [
  { text: "git commit", icon: Terminal, className: "snippet-one" },
  { text: "PASS", icon: CheckCircle2, className: "snippet-two" },
  { text: "FLAKY TEST", icon: XCircle, className: "snippet-three" },
  { text: "return true;", icon: Code2, className: "snippet-four" },
  { text: "main → CI", icon: GitBranch, className: "snippet-five" },
  { text: "a7f93c2", icon: GitCommit, className: "snippet-six" }
];

export default function DeveloperDecor() {
  return (
    <div className="developer-decor" aria-hidden="true">

      <div className="dev-orbit orbit-a"/>
      <div className="dev-orbit orbit-b"/>

      <div className="dev-coordinate coordinate-a">+</div>
      <div className="dev-coordinate coordinate-b">+</div>

      {snippets.map((item, i) => (
        <motion.div
          key={item.text}
          className={`dev-snippet ${item.className}`}
          animate={{
            y: [-7, 9, -7],
            rotate: [-3, 3, -3]
          }}
          transition={{
            duration: 4 + i * 0.65,
            delay: i * 0.4,
            repeat: Infinity,
            ease: "easeInOut"
          }}
        >
          <item.icon size={17}/>
          <span>{item.text}</span>
        </motion.div>
      ))}

      <span className="dev-bracket bracket-left">{"{"}</span>
      <span className="dev-bracket bracket-right">{"}"}</span>

      <div className="dev-code-window">
        <div className="dev-window-header">
          <i/><i/><i/>
          <span>auth.test.ts</span>
        </div>

        <div className="dev-code-lines">
          <div><em>01</em> <b>describe</b>("auth", () =&gt; {"{"}</div>
          <div><em>02</em> &nbsp;<b>test</b>("login", () =&gt; {"{"}</div>
          <div><em>03</em> &nbsp;&nbsp;expect(result).toBe(true);</div>
          <div><em>04</em> &nbsp;{"}"});</div>
          <div><em>05</em> {"}"});</div>
          <div className="dev-code-output">✓ Execution complete<span>_</span></div>
        </div>
      </div>

      <svg className="dev-git-trace"
        viewBox="0 0 600 90"
        preserveAspectRatio="xMidYMid meet">

        <path
          d="M10 45H130Q150 45 170 15H300Q320 15 340 45H590"
          stroke="#20211E"
          strokeWidth="1.3"
          fill="none"
          opacity=".3"
        />

        <path
          d="M10 45H130Q150 45 170 75H300Q320 75 340 45"
          stroke="#F50046"
          strokeWidth="1.5"
          fill="none"
          strokeDasharray="5 5"
        />

        <motion.path
          d="M10 45H130Q150 45 170 15H300Q320 15 340 45H590"
          stroke="#20211E"
          strokeWidth="2"
          fill="none"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{
            duration: 5,
            repeat: Infinity,
            repeatDelay: 1
          }}
        />

        {[
          [10,45], [70,45], [130,45],
          [200,15], [270,15], [200,75],
          [270,75], [340,45], [420,45],
          [500,45], [590,45]
        ].map(([x,y],i) => (
          <motion.circle
            key={i}
            cx={x}
            cy={y}
            r="5"
            fill={y === 75 ? "#F50046" : "#CCFF00"}
            stroke="#20211E"
            animate={{ opacity: [.4,1,.4] }}
            transition={{
              duration: 2,
              delay: i*.15,
              repeat: Infinity
            }}
          />
        ))}
      </svg>

      <div className="dev-trace-caption">
        <span>GIT / EXECUTION TRACE</span>
        <span>● CI PIPELINE</span>
      </div>

    </div>
  );
}
