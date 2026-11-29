import { describe, expect, it } from "vitest";
import {
  formatInheritedConfirmedAt,
  resolveInheritPlanAction,
} from "@/views/RecipeDesigner/agentInheritPlan";

const source = {
  draftId: "draft-first",
  name: "均衡营养 | 红薯鸡肉",
  confirmedAt: "2026-11-29T06:30:00.000Z",
  constraintCount: 3,
  nonNutrientCount: 2,
  fingerprint: "fp-1",
};

describe("resolveInheritPlanAction", () => {
  it("本单有已确认方案、本份还没有方案时显示", () => {
    expect(
      resolveInheritPlanAction({ source, session: null, running: false }),
    ).toBe("inherit");
    expect(
      resolveInheritPlanAction({
        source,
        session: { phase: "PLAN", planConfirmedAt: null, plan: null },
        running: false,
      }),
    ).toBe("inherit");
  });

  it("本单没有可沿用的方案时不显示", () => {
    expect(
      resolveInheritPlanAction({ source: null, session: null, running: false }),
    ).toBe("none");
  });

  it("本份方案已确认时不显示", () => {
    expect(
      resolveInheritPlanAction({
        source,
        session: {
          phase: "SELECT",
          planConfirmedAt: "2026-11-29T07:00:00.000Z",
          plan: null,
        },
        running: false,
      }),
    ).toBe("none");
  });

  it("已经进入配方编辑时不显示（改了会和配方对不上）", () => {
    expect(
      resolveInheritPlanAction({
        source,
        session: { phase: "DESIGN", planConfirmedAt: null, plan: null },
        running: false,
      }),
    ).toBe("none");
  });

  it("AI 正在跑时不显示", () => {
    expect(
      resolveInheritPlanAction({ source, session: null, running: true }),
    ).toBe("none");
  });

  it("已经沿用自同一份时不再提示", () => {
    expect(
      resolveInheritPlanAction({
        source,
        session: {
          phase: "PLAN",
          planConfirmedAt: null,
          plan: {
            summary: "沿用",
            constraints: [],
            nonNutrient: [],
            inheritedFrom: {
              draftId: "draft-first",
              name: "均衡营养 | 红薯鸡肉",
              confirmedAt: "2026-11-29T06:30:00.000Z",
            },
          },
        },
        running: false,
      }),
    ).toBe("none");
  });

  it("来源那份后来改过，提示再同步一次", () => {
    const session = {
      phase: "PLAN" as const,
      planConfirmedAt: null,
      plan: {
        summary: "沿用",
        constraints: [],
        nonNutrient: [],
        inheritedFrom: {
          draftId: "draft-first",
          name: "均衡营养 | 红薯鸡肉",
          confirmedAt: "2026-11-29T06:30:00.000Z",
        },
      },
    };
    expect(
      resolveInheritPlanAction({
        source: { ...source, confirmedAt: "2026-11-29T08:00:00.000Z" },
        session,
        running: false,
      }),
    ).toBe("sync");
  });

  it("之前沿用自别的份，仍然可以提供沿用入口", () => {
    expect(
      resolveInheritPlanAction({
        source,
        session: {
          phase: "PLAN",
          planConfirmedAt: null,
          plan: {
            summary: "沿用",
            constraints: [],
            nonNutrient: [],
            inheritedFrom: {
              draftId: "draft-other",
              name: "另一份",
              confirmedAt: "2026-11-28T06:30:00.000Z",
            },
          },
        },
        running: false,
      }),
    ).toBe("inherit");
  });

  it("时间没变但内容指纹变了，仍然提示同步", () => {
    expect(
      resolveInheritPlanAction({
        source: { ...source, fingerprint: "fp-2" },
        session: {
          phase: "PLAN",
          planConfirmedAt: null,
          plan: {
            summary: "沿用",
            constraints: [],
            nonNutrient: [],
            inheritedFrom: {
              draftId: "draft-first",
              name: "均衡营养 | 红薯鸡肉",
              confirmedAt: source.confirmedAt,
              fingerprint: "fp-1",
            },
          },
        },
        running: false,
      }),
    ).toBe("sync");
  });

  it("指纹一致时不提示，哪怕确认时间被重新写过", () => {
    expect(
      resolveInheritPlanAction({
        source,
        session: {
          phase: "PLAN",
          planConfirmedAt: null,
          plan: {
            summary: "沿用",
            constraints: [],
            nonNutrient: [],
            inheritedFrom: {
              draftId: "draft-first",
              name: "均衡营养 | 红薯鸡肉",
              confirmedAt: "2026-11-29T09:00:00.000Z",
              fingerprint: "fp-1",
            },
          },
        },
        running: false,
      }),
    ).toBe("none");
  });
});

describe("formatInheritedConfirmedAt", () => {
  it("格式化成 MM-DD HH:mm", () => {
    const formatted = formatInheritedConfirmedAt("2026-11-29T06:30:00.000Z");
    expect(formatted).toMatch(/^11-29 \d{2}:\d{2}$/);
  });

  it("非法时间返回空串，不显示 NaN", () => {
    expect(formatInheritedConfirmedAt("not-a-date")).toBe("");
  });
});
