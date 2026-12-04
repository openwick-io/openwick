/** Starter script for the editor: short, commented, runs as-is. */
export const STARTER_SCRIPT = `# name: My first indicator
# kind: indicator
# description: Two moving averages. Edit me and press Ctrl+Enter.
#
# A script runs once over the bars on your chart (oldest to newest).
# Inputs: open, high, low, close, volume, time (lists of numbers).
# Outputs: plot(), hline() for indicators and signal() for strategies.
# Docs: https://github.com/openwick-io/openwick-engine/blob/main/docs/LANGUAGE.md

fast = ema(close, param("fast", 12))   # param() adds a setting you can change in the app
slow = ema(close, param("slow", 26))

plot("Fast EMA", fast, color="#4f8cff")
plot("Slow EMA", slow, color="#f5a524")

# Want a strategy instead? Add "# kind: strategy" at the top and emit signals:
#
# up = crossover(fast, slow)
# for i in range(len(close)):
#     if up[i]:
#         signal(i, "buy", note="fast crossed above slow")
`;
