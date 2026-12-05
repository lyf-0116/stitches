import { createStitches } from '../src/index.js'

const createMockMediaGroup = (cssText = '@media{}') => ({
	type: 4,
	cssText,
	cssRules: [],
	insertRule(rule, index = this.cssRules.length) {
		this.cssRules.splice(index, 0, { type: 1, cssText: rule, selectorText: rule.slice(0, rule.indexOf('{')) })
	},
})

const createMockHydratableSheet = () => {
	const styledGroup = createMockMediaGroup()
	const responsiveGroup = createMockMediaGroup()
	const rules = [
		{ type: 1, cssText: '--sxs { --sxs:2 hydra-c-claimed-base; }' },
		styledGroup,
		{ type: 1, cssText: '--sxs { --sxs:4 hydra-c-claimed-responsive; }' },
		responsiveGroup,
	]

	const sheet = {
		href: null,
		cssRules: rules,
		insertRule(rule, index = rules.length) {
			if (rule.startsWith('--sxs')) {
				rules.splice(index, 0, { type: 1, cssText: rule })
			} else if (rule.startsWith('@media')) {
				rules.splice(index, 0, createMockMediaGroup(rule))
			}
		},
	}

	return { sheet, styledGroup, responsiveGroup }
}

describe('Sheet single insertion entry', () => {
	test('hydrated marker keys are claimed and known classes are not re-inserted', () => {
		const mock = createMockHydratableSheet()
		const { css, sheet } = createStitches({
			prefix: 'hydra',
			root: { styleSheets: [mock.sheet] },
		})

		expect(sheet.insert).toBeInstanceOf(Function)
		expect(sheet.has).toBeInstanceOf(Function)

		expect(sheet.rules.styled.order).toBe(2)
		expect(sheet.rules.resonevar.order).toBe(4)
		expect(sheet.rules.styled.cache.has('hydra-c-claimed-base')).toBe(true)
		expect(sheet.rules.resonevar.cache.has('hydra-c-claimed-responsive')).toBe(true)

		// a component whose base class was already present in the first-paint marker
		const Claimed = css.withConfig({ componentId: 'claimed-base' })({ color: 'red' })
		const claimedDescriptor = Claimed()

		expect(claimedDescriptor.className).toBe('hydra-c-claimed-base')
		expect(mock.styledGroup.cssRules.length).toBe(0)
		expect(sheet.has('styled', 'hydra-c-claimed-base')).toBe(true)

		// brand-new styles after hydration are still delivered into the claimed group
		const Fresh = css({ color: 'blue' })
		const freshClassName = Fresh().className

		expect(sheet.rules.styled.cache.has(freshClassName)).toBe(true)
		expect(mock.styledGroup.cssRules.length).toBe(1)
		expect(mock.styledGroup.cssRules[0].cssText).toBe(`.${freshClassName}{color:blue}`)
	})

	test('the mouth dedupes direct rules and keeps the deferred queue on raw delivery', () => {
		const { css, getCssText, sheet } = createStitches({ prefix: 'sqmouth' })

		const Direct = css({ color: 'red' })
		const directDescriptor = Direct()
		const directClass = directDescriptor.className

		expect(sheet.has('styled', directClass)).toBe(true)
		expect(sheet.rules.styled.group.cssRules.length).toBe(1)

		// re-rendering the same component is deduplicated by the sheet cache
		Direct()
		expect(sheet.rules.styled.group.cssRules.length).toBe(1)

		// a styled component wrapping a third-party component is delivered through the queue
		function ThirdPartyComponent() {
			return null
		}

		const Deferred = css(ThirdPartyComponent, { color: 'blue' })
		const deferredDescriptor = Deferred()
		const deferredClass = deferredDescriptor.className

		expect(sheet.rules.styled.cache.has(deferredClass)).toBe(true)
		expect(deferredDescriptor.deferredInjector).toBeInstanceOf(Function)

		const rulesBeforeFlush = sheet.rules.styled.group.cssRules.length

		// admission happened at render, but delivery is still queued
		expect(rulesBeforeFlush).toBe(1)

		deferredDescriptor.deferredInjector()

		const rulesAfterFlush = sheet.rules.styled.group.cssRules.length
		expect(rulesAfterFlush).toBe(rulesBeforeFlush + 1)
		expect(getCssText().includes(`.${deferredClass}{color:blue}`)).toBe(true)

		// flushing again and re-rendering must not deliver the batch twice
		deferredDescriptor.deferredInjector()
		Deferred()
		expect(sheet.rules.styled.group.cssRules.length).toBe(rulesAfterFlush)
		expect((getCssText().match(new RegExp(`\\.${deferredClass}\\{color:blue\\}`, 'g')) || []).length).toBe(1)
	})
})
