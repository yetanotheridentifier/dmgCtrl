import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCardDrag, useDragScrubber } from '../hooks/useDragScrubber'

// Minimum viable mock events -- only the fields the hook reads
const pointerDown = (clientY: number) => ({
  clientY, clientX: 100, currentTarget: { setPointerCapture: vi.fn() },
})

const pointerMove = (clientY: number) => ({ clientY, clientX: 100 })

// startY=300, FAR_DRAG_END_Y=100 gives delta=200, producing value well above any cap in tests.
const FAR_DRAG_END_Y = 100

function drag(result: { current: ReturnType<typeof useDragScrubber> }, type: '+' | '-', endY = FAR_DRAG_END_Y) {
  act(() => { result.current.handlePointerDown(type)(pointerDown(300) as unknown as React.PointerEvent<HTMLButtonElement>) })
  act(() => { result.current.handlePointerMove(pointerMove(endY) as unknown as React.PointerEvent<HTMLButtonElement>) })
}

describe('useDragScrubber -- dynamic upper bounds', () => {

  it('+ drag value is capped at maxIncrement', () => {
    const { result } = renderHook(() => useDragScrubber(vi.fn(), vi.fn(), 4, 20))
    drag(result, '+')
    expect(result.current.dragIndicator?.value).toBe(4)
  })

  it('+ drag calls onIncrement with the capped value on release', () => {
    const onIncrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(onIncrement, vi.fn(), 3, 20))
    drag(result, '+')
    act(() => { result.current.handlePointerUp() })
    expect(onIncrement).toHaveBeenCalledOnce()
    expect(onIncrement).toHaveBeenCalledWith(3)
  })

  it('+ scrubber does not activate when maxIncrement is 1', () => {
    const onIncrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(onIncrement, vi.fn(), 1, 20))
    drag(result, '+')
    expect(result.current.dragIndicator).toBeNull()
    act(() => { result.current.handlePointerUp() })
    expect(onIncrement).not.toHaveBeenCalled()
  })

  it('+ scrubber does not activate when maxIncrement is 0', () => {
    const onIncrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(onIncrement, vi.fn(), 0, 20))
    drag(result, '+')
    expect(result.current.dragIndicator).toBeNull()
    act(() => { result.current.handlePointerUp() })
    expect(onIncrement).not.toHaveBeenCalled()
  })

  it('- drag value is capped at maxDecrement', () => {
    const { result } = renderHook(() => useDragScrubber(vi.fn(), vi.fn(), 20, 3))
    drag(result, '-')
    expect(result.current.dragIndicator?.value).toBe(3)
  })

  it('- drag calls onDecrement with the capped value on release', () => {
    const onDecrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(vi.fn(), onDecrement, 20, 3))
    drag(result, '-')
    act(() => { result.current.handlePointerUp() })
    expect(onDecrement).toHaveBeenCalledOnce()
    expect(onDecrement).toHaveBeenCalledWith(3)
  })

  it('- scrubber does not activate when maxDecrement is 1', () => {
    const onDecrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(vi.fn(), onDecrement, 20, 1))
    drag(result, '-')
    expect(result.current.dragIndicator).toBeNull()
    act(() => { result.current.handlePointerUp() })
    expect(onDecrement).not.toHaveBeenCalled()
  })

  it('- scrubber does not activate when maxDecrement is 0', () => {
    const onDecrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(vi.fn(), onDecrement, 20, 0))
    drag(result, '-')
    expect(result.current.dragIndicator).toBeNull()
    act(() => { result.current.handlePointerUp() })
    expect(onDecrement).not.toHaveBeenCalled()
  })

})

describe('useDragScrubber -- single tap', () => {

  it('+ single tap calls onIncrement with 1', () => {
    const onIncrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(onIncrement, vi.fn(), 20, 20))
    act(() => { result.current.handleClick('+')() })
    expect(onIncrement).toHaveBeenCalledOnce()
    expect(onIncrement).toHaveBeenCalledWith(1)
  })

  it('- single tap calls onDecrement with 1', () => {
    const onDecrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(vi.fn(), onDecrement, 20, 20))
    act(() => { result.current.handleClick('-')() })
    expect(onDecrement).toHaveBeenCalledOnce()
    expect(onDecrement).toHaveBeenCalledWith(1)
  })

})

describe('drag distance -- 16px a point past the 15px dead zone', () => {

  it.each([[15, 2], [31, 3], [47, 4], [175, 12]])('a button dragged %ipx reads %i', (px, value) => {
    const { result } = renderHook(() => useDragScrubber(vi.fn(), vi.fn(), 20, 20))
    drag(result, '+', 300 - px)
    expect(result.current.dragIndicator?.value).toBe(value)
  })

  it.each([[15, 1], [31, 2], [47, 3], [175, 11]])('the card dragged %ipx reads %i', (px, value) => {
    const { result } = renderHook(() => useCardDrag(vi.fn(), vi.fn(), vi.fn(), 20, 20, true))
    act(() => { result.current.onPointerDown(pointerDown(300) as unknown as React.PointerEvent<HTMLElement>) })
    act(() => { result.current.onPointerMove(pointerMove(300 - px) as unknown as React.PointerEvent<HTMLElement>) })
    expect(result.current.amount?.value).toBe(value)
  })

})

describe('useDragScrubber -- enabled flag', () => {

  it('drag does not activate when enabled is false (+ button)', () => {
    const onIncrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(onIncrement, vi.fn(), 20, 20, false))
    drag(result, '+')
    expect(result.current.dragIndicator).toBeNull()
    act(() => { result.current.handlePointerUp() })
    expect(onIncrement).not.toHaveBeenCalled()
  })

  it('drag does not activate when enabled is false (- button)', () => {
    const onDecrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(vi.fn(), onDecrement, 20, 20, false))
    drag(result, '-')
    expect(result.current.dragIndicator).toBeNull()
    act(() => { result.current.handlePointerUp() })
    expect(onDecrement).not.toHaveBeenCalled()
  })

  it('single tap still works when enabled is false (+ button)', () => {
    const onIncrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(onIncrement, vi.fn(), 20, 20, false))
    act(() => { result.current.handleClick('+')() })
    expect(onIncrement).toHaveBeenCalledOnce()
    expect(onIncrement).toHaveBeenCalledWith(1)
  })

  it('single tap still works when enabled is false (- button)', () => {
    const onDecrement = vi.fn()
    const { result } = renderHook(() => useDragScrubber(vi.fn(), onDecrement, 20, 20, false))
    act(() => { result.current.handleClick('-')() })
    expect(onDecrement).toHaveBeenCalledOnce()
    expect(onDecrement).toHaveBeenCalledWith(1)
  })

})
