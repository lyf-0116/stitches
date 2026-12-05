import { getNonce } from './utility/getNonce.js'

/**
 * Rules in the sheet appear in this order:
 * 1. theme rules (themed)
 * 2. global rules (global)
 * 3. component rules (styled)
 * 4. non-responsive variants rules (onevar)
 * 5. responsive variants rules (resonevar)
 * 6. compound variants rules (allvar)
 * 7. inline rules (inline)
 */
/** @type {RuleGroupNames} */
export const names = ['themed', 'global', 'styled', 'onevar', 'resonevar', 'allvar', 'inline']

const isSheetAccessible = (/** @type {CSSStyleSheet} */ sheet) => {
	if (sheet.href && !sheet.href.startsWith(location.origin)) {
		return false
	}

	try {
		return !!sheet.cssRules
	} catch (e) {
		return false
	}
}

/**
 * Reads the payload of a `--sxs` indicator rule.
 *
 * The payload is `<group-order> <dedup-key>...` and is serialized back by
 * `toString`. Reading the declaration value (instead of trimming a fixed
 * number of characters) keeps hydration compatible with the whitespace
 * normalization performed by different CSSOM implementations.
 * @param {string} cssText
 * @returns {string[]}
 */
const readMarkerPayload = (cssText) => {
	const declaration = /\{[^}]*?--sxs\s*:\s*([^;}]*)/.exec(cssText)

	if (!declaration) return []

	const payload = declaration[1].trim()

	return payload ? payload.split(/\s+/) : []
}

export const createSheet = (/** @type {DocumentOrShadowRoot} */ root) => {
	/** @type {SheetGroup} Object hosting the hydrated stylesheet. */
	let groupSheet

	/**
	 * The single entry point for registering style rules with the sheet.
	 *
	 * The sheet owns both the group routing (the canonical `names` order)
	 * and the dedup state (`group.cache`). The same cache is claimed from
	 * the `--sxs` markers during hydration and serialized into them by
	 * `toString`, so a key already present in the first-paint stylesheet is
	 * never admitted again.
	 *
	 * `target` is the delivery surface for generated `cssText` chunks. It
	 * defaults to the group's real CSSOM `apply`; while a `styled` component
	 * wraps a third-party component it is the deferred-injection queue. The
	 * queue only transports already-admitted chunks and is flushed through
	 * the raw group `apply`, so dedup never runs a second time at flush and
	 * the queued batch is always delivered.
	 *
	 * @param {GroupName} groupName Name of the group to insert into.
	 * @param {string} key Unique dedup key (class name or content hash).
	 * @param {{ [groupName: string]: { apply: (cssText: string) => void } }} [target] Delivery surface (`rules` of the sheet or of the deferrer).
	 * @returns {((cssText: string) => void) | null} Sink for rule chunks, or `null` when the key is known.
	 */
	const insert = (groupName, key, target) => {
		const group = groupSheet.rules[groupName]

		if (!group || group.cache.has(key)) return null

		group.cache.add(key)

		const deliveryRules = target || groupSheet.rules

		return (cssText) => {
			const deliveryGroup = deliveryRules[groupName] || group

			deliveryGroup.apply(cssText)
		}
	}

	/**
	 * Checks whether a key has already been admitted to a group.
	 * @param {GroupName} groupName
	 * @param {string} key
	 * @returns {boolean}
	 */
	const has = (groupName, key) => {
		const group = groupSheet.rules[groupName]

		return !!group && group.cache.has(key)
	}

	const toString = () => {
		const { cssRules } = groupSheet.sheet
		return [].map
			.call(cssRules, (cssRule, cssRuleIndex) => {
				const { cssText } = cssRule

				let lastRuleCssText = ''

				if (cssText.startsWith('--sxs')) return ''

				if (cssRules[cssRuleIndex - 1] && (lastRuleCssText = cssRules[cssRuleIndex - 1].cssText).startsWith('--sxs')) {
					if (!cssRule.cssRules.length) return ''

					for (const name in groupSheet.rules) {
						if (groupSheet.rules[name].group === cssRule) {
							const { order, cache } = groupSheet.rules[name]

							return `--sxs{--sxs:${[order, ...cache].join(' ')}}${cssText}`
						}
					}

					return cssRule.cssRules.length ? `${lastRuleCssText}${cssText}` : ''
				}

				return cssText
			})
			.join('')
	}

	const reset = () => {
		if (groupSheet) {
			const { rules, sheet } = groupSheet

			if (!sheet.deleteRule) {
				while (Object(Object(sheet.cssRules)[0]).type === 3) sheet.cssRules.splice(0, 1)

				sheet.cssRules = []
			}

			for (const groupName in rules) {
				delete rules[groupName]
			}
		}

		/** @type {StyleSheetList} */
		const sheets = Object(root).styleSheets || []

		// iterate all stylesheets until a hydratable stylesheet is found
		for (const sheet of sheets) {
			if (!isSheetAccessible(sheet)) continue

			for (let index = 0, rules = sheet.cssRules; rules[index]; ++index) {
				/** @type {CSSStyleRule} Possible indicator rule. */
				const check = Object(rules[index])

				// a hydratable set of rules will start with a style rule (type: 1), ignore all others
				if (check.type !== 1) continue

				/** @type {CSSMediaRule} Possible styling group. */
				const group = Object(rules[index + 1])

				// a hydratable set of rules will follow with a media rule (type: 4), ignore all others
				if (group.type !== 4) continue

				++index

				const { cssText } = check

				// a hydratable style rule will have a selector of `--sxs`, ignore all others
				if (!cssText.startsWith('--sxs')) continue

				const marker = readMarkerPayload(cssText)

				/** @type {GroupName} Name of the group. */
				const groupOrder = Number(marker[0])
				const groupName = names[groupOrder]

				// a hydratable style rule will have a parsable group, ignore all others
				if (!groupName) continue

				// create a group sheet if one does not already exist
				if (!groupSheet) groupSheet = { sheet, reset, rules: {}, toString, insert, has }

				// add the group to the group sheet
				groupSheet.rules[groupName] = {
					group,
					index,
					order: groupOrder,
					cache: new Set(marker.slice(1)),
				}
			}

			// if a hydratable stylesheet is found, stop looking
			if (groupSheet) break
		}

		// if no hydratable stylesheet is found
		if (!groupSheet) {
			const createCSSMediaRule = (/** @type {string} */ sourceCssText, type) => {
				return /** @type {CSSMediaRule} */ ({
					type,
					cssRules: [],
					insertRule(cssText, index) {
						this.cssRules.splice(index, 0, createCSSMediaRule(cssText, {
							import: 3,
							undefined: 1
						}[(cssText.toLowerCase().match(/^@([a-z]+)/) || [])[1]] || 4))
					},
					get cssText() {
						return sourceCssText === '@media{}' ? `@media{${[].map.call(this.cssRules, (cssRule) => cssRule.cssText).join('')}}` : sourceCssText
					},
				})
			}

			const createSheet = () => {
				if (!root) {
					return createCSSMediaRule('', 'text/css')
				}
				const styleEl = document.createElement('style')
				const nonce = getNonce()
				if (nonce) {
					styleEl.setAttribute('nonce', nonce)
				}
				return (root.head || root).appendChild(styleEl).sheet
			}

			groupSheet = {
				sheet: createSheet(),
				rules: {},
				reset,
				toString,
				insert,
				has,
			}
		}

		const { sheet, rules } = groupSheet
		for (let i = names.length - 1; i >= 0; --i) {
			// name of group on current index
			const name = names[i]
			if (!rules[name]) {
				// name of prev group
				const prevName = names[i + 1]
				// get the index of that prev group or else get the length of the whole sheet
				const index = rules[prevName] ? rules[prevName].index : sheet.cssRules.length
				// insert the grouping & the sxs rule
				sheet.insertRule('@media{}', index)
				sheet.insertRule(`--sxs{--sxs:${i}}`, index)
				// add the group to the group sheet
				rules[name] = { group: sheet.cssRules[index + 1], index, order: i, cache: new Set() }
			}
			addApplyToGroup(rules[name])
		}
	}

	reset()

	return groupSheet
}

const addApplyToGroup = (/** @type {RuleGroup} */ group) => {
	const groupingRule = group.group

	let index = groupingRule.cssRules.length

	group.apply = (cssText) => {
		try {
			groupingRule.insertRule(cssText, index)

			++index
		} catch (__) {
			// do nothing and continue
		}
	}
}
/** Pending rules for injection */
const $pr = Symbol()

/**
 * When a stitches component is extending some other random react component,
 * it’s gonna create a react component (Injector) using this function and then render it after the children,
 * this way, we would force the styles of the wrapper to be injected after the wrapped component
 */
export const createRulesInjectionDeferrer = (globalSheet) => {
	// the injection deferrer
	function injector() {
		for (let i = 0; i < injector[$pr].length; i++) {
			const [sheet, cssString] = injector[$pr][i]
			globalSheet.rules[sheet].apply(cssString)
		}
		injector[$pr] = []
		return null
	}
	// private prop to store pending rules
	injector[$pr] = []
	// mocking the rules.apply api used on the sheet
	injector.rules = {}
	// creating the apply methods under rules[something]
	names.forEach((sheetName) => (injector.rules[sheetName] = { apply: (rule) => injector[$pr].push([sheetName, rule]) }))
	return injector
}
