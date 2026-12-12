# PayGuard · StockShield Architecture

## Product architecture
The project is a static React/Vite dashboard with a pure TypeScript policy module. The first MVP intentionally does not add a signer, transaction builder, external market-data dependency, database, or autonomous execution path. Sample discovery data is treated as untrusted evidence and passed through deterministic checks before rendering.

## Design direction
**Design movement:** forensic operations console / financial SOC. The interface feels like a calm security workbench: dense evidence, quiet surfaces, sharp status colors, and no decorative marketing hero.

**Core principles:** evidence before opinion; safe defaults and visible refusals; high information density with clear hierarchy; every status has a reason.

**Color philosophy:** deep ink and warm paper create a controlled audit-room feel. Acid lime is reserved for verified/eligible signals; amber and coral are reserved for policy attention and blocks. Blue is used only for interactive focus and secondary navigation.

**Layout paradigm:** a fixed slim rail anchors the system, while the main canvas uses a wide status band followed by asymmetrical evidence columns and stacked review cards. It should feel like moving through an investigation, not browsing a centered landing page.

**Signature elements:** lime hairline status marks; monospaced evidence labels and timestamps; blocked cards with a coral left rule and machine-readable reason code.

**Interaction philosophy:** editing the mandate should feel like changing a control plane: values are visible, bounded, and immediately reflected in the paper proposal. Approval is always a review action, never a transaction action.

**Animation:** use restrained 150–220ms transitions for cards and numeric changes; the only looping motion is a low-contrast signal pulse/orbit that communicates live policy state. Never animate a positive verdict into view without its evidence.

**Typography system:** use a strong grotesk sans for interface hierarchy with a compact mono for labels, contract addresses, timestamps, and reason codes. Headings are short and sentence case; labels are uppercase with tracking.

**Brand essence:** the guardrail between an agent's stock research and an unsafe decision. Personality: vigilant, legible, disciplined.

**Brand voice:** direct, factual, and non-promotional. Example lines: “Proposal ready for review. No transaction was signed or submitted.” “Evidence missing is a block, not a guess.”

**Wordmark & logo:** a small shield outline interrupted by a vertical signal bar, paired with PAYGUARD in spaced capitals and a STOCKSHIELD sublabel.

**Signature brand color:** signal lime (#C6F36B), used sparingly as the mark of verified evidence.

## Reference notes
The refinement pass borrows principles rather than assets or branding. AI for UI informed the insistence on explicit spacing and type rules instead of generic template polish. Transitions.dev informed named motion tokens, transform-based motion, and a `prefers-reduced-motion` fallback; the dashboard uses these for the live pulse, signal orb, hover lift, and proposal width updates. Taste Skill informed the emphasis on dashboard questions, responsive checks, and a small number of intentional visual elements. StageShow was checked but is currently only a “coming soon” placeholder, so it contributed no implementation pattern. The public stock-dashboard search results reinforced the use of compact table hierarchy, current-state summaries, and visible risk context rather than chart decoration.

The result is intentionally not a 3D-heavy interface: one low-contrast orbiting signal motif gives the review header a slight sense of depth, while the security evidence remains still and legible.

## Code organization
- `client/src/pages/Home.tsx` owns dashboard composition and local mandate controls.
- The Agent section in `client/src/pages/Home.tsx` exposes StockShield's allowed capabilities, latest policy event, and advisory-only boundary without granting execution access.
- `client/src/lib/guardedPortfolio.ts` owns mandate validation, eligibility decisions, deterministic allocation, and the response contract.
- `client/src/index.css` owns the custom dark console visual system.
- `client/public/manus-routes.json` declares the single `/` page.
- `client/src/lib/guardedPortfolio.test.ts` protects the policy behavior with focused tests.
