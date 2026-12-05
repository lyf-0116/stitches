import { createMemo } from '../utility/createMemo.js'
import { define } from '../utility/define.js'

import { toCssRules } from '../convert/toCssRules.js'
import { toHash } from '../convert/toHash.js'

const createGlobalCssFunctionMap = createMemo()

/** Returns a function that applies global styles. */
export const createGlobalCssFunction = (
	 config,
	 sheet
) => createGlobalCssFunctionMap(config, () => (
	 ...styles
) => {
	const render = () => {
		for (let style of styles) {
			style = typeof style === 'object' && style || {}

			const uuid = toHash(style)
			const applyGlobalRule = sheet.insert('global', uuid)

			if (applyGlobalRule) {
				// support @import rules
				if ('@import' in style) {
					let importIndex = [].indexOf.call(sheet.sheet.cssRules, sheet.rules.themed.group) - 1

					// wrap import in quotes as a convenience
					for (
						let importValue of /** @type {string[]} */ ([].concat(style['@import']))
					) {
						importValue = importValue.includes('"') || importValue.includes("'") ? importValue : `"${importValue}"`

						sheet.sheet.insertRule(`@import ${importValue};`, importIndex++)
					}

					delete style['@import']
				}

				toCssRules(style, [], [], config, applyGlobalRule)
			}
		}

		return ''
	}

	return define(render, {
		toString: render,
	})
})
