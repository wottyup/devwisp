import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const load = async (name) => {
  const source = await readFile(new URL(`../../../src/features/composer/annotation/${name}.ts`, import.meta.url), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`)
}
const geometry = await load('annotationGeometry'), strokes = await load('annotationStroke')
test('pointer coordinates use the image bounds after zoom, scrolling and touch offsets', () => {
  assert.deepEqual(geometry.imagePoint({ x: 260, y: 350 }, { x: -140, y: 50, width: 1600, height: 1200 }, { width: 800, height: 600 }), { x: 200, y: 150 })
  assert.deepEqual(geometry.imagePoint({ x: -20, y: 10000 }, { x: 0, y: 0, width: 100, height: 300 }, { width: 400, height: 6000 }), { x: 0, y: 6000 })
})
test('reverse rectangles and short arrows remain valid', () => {
  assert.equal(geometry.rectanglePath({ x: 50, y: 60 }, { x: 10, y: 20 }), 'M 50 60 L 10 60 L 10 20 L 50 20 Z')
  assert.equal(geometry.arrowPath({ x: 0, y: 0 }, { x: 1, y: 1 }, 4), '')
  assert.match(geometry.arrowPath({ x: 0, y: 0 }, { x: 100, y: 100 }, 4), /^M 0 0 L 100 100 M /)
})
test('clear is undoable, redo restores marks, a new edit invalidates redo', () => {
  const mark = { kind: 'path', path: 'M 1 1 L 4 4', color: '#ef4444', width: 2 }
  const first = geometry.changeAnnotations(geometry.emptyAnnotationHistory, [mark])
  const cleared = geometry.changeAnnotations(first, [])
  assert.deepEqual(geometry.undoAnnotation(cleared).present, [mark])
  assert.deepEqual(geometry.redoAnnotation(geometry.undoAnnotation(cleared)).present, [])
  assert.equal(geometry.changeAnnotations(geometry.undoAnnotation(cleared), [mark, mark]).future.length, 0)
  assert.equal(geometry.undoAnnotation(geometry.emptyAnnotationHistory), geometry.emptyAnnotationHistory)
})
test('long brush strokes settle chunks without losing bounds or final point', () => {
  const stroke = strokes.startStroke({ x: 0, y: 0 }), paths = []
  for (let i = 1; i <= 1000; i++) { const chunk = strokes.addStrokePoint(stroke, { x: i, y: i % 70 }); if (chunk) paths.push(chunk) }
  assert.equal(paths.length, 9)
  assert.equal(stroke.points.length, 1001)
  assert.match(strokes.openStrokePath(stroke), / L 1000 20$/)
  assert.equal(strokes.strokeBounds(stroke, 4).width, 1014)
})
