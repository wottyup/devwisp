package com.sevencnup.devwisp

import android.content.Context
import android.graphics.Rect
import android.view.KeyEvent
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

internal enum class ComposerSendMode(val value: String, val title: String, val description: String) {
    BUTTON("button", "按钮发送", "回车换行，点击发送按钮发送。"),
    ENTER("enter", "回车发送", "点键盘上的「发送」提交消息，点输入框里的「换行」另起一行。"),
    ;

    companion object {
        fun fromPreference(value: String?) = entries.firstOrNull { it.value == value } ?: BUTTON
    }
}

/** Multiline drafts retain native editing; only an explicit send action submits them. */
internal class ComposerInputView(context: Context) : EditText(context) {
    var onSendRequest: () -> Unit = {}
    var sendScope: () -> String = { "" }
    private var enterKey: Int? = null
    private var enterScope = ""
    private var sendOnKeyUp = false

    var sendMode = ComposerSendMode.BUTTON
        set(value) {
            field = value
            sendOnKeyUp = false
            imeOptions = editorOptions(imeOptions)
        }

    init {
        setOnEditorActionListener { _, action, event ->
            if (action != EditorInfo.IME_ACTION_SEND) false
            else {
                if (event == null && sendMode == ComposerSendMode.ENTER && canSubmit()) onSendRequest()
                true
            }
        }
    }

    fun insertLineBreak() {
        if (sendMode != ComposerSendMode.ENTER || !isEnabled || !isShown) return
        sendOnKeyUp = false
        requestFocus()
        val start = selectionStart.takeIf { it >= 0 } ?: text.length
        val end = selectionEnd.takeIf { it >= 0 } ?: start
        val wasComposing = composing()
        if (wasComposing) clearComposingText()
        text.replace(minOf(start, end), maxOf(start, end), "\n")
        setSelection(minOf(start, end) + 1)
        val keyboard = context.getSystemService(InputMethodManager::class.java)
        if (wasComposing) keyboard?.restartInput(this)
        keyboard?.showSoftInput(this, 0)
    }

    private fun editorOptions(options: Int): Int {
        val base = options and EditorInfo.IME_MASK_ACTION.inv() and EditorInfo.IME_FLAG_NO_ENTER_ACTION.inv()
        return base or EditorInfo.IME_FLAG_NO_EXTRACT_UI or if (sendMode == ComposerSendMode.ENTER) {
            EditorInfo.IME_ACTION_SEND
        } else EditorInfo.IME_FLAG_NO_ENTER_ACTION or EditorInfo.IME_ACTION_NONE
    }

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val connection = super.onCreateInputConnection(outAttrs)
        // TextView otherwise adds NO_ENTER_ACTION again for a multiline input.
        outAttrs.imeOptions = editorOptions(outAttrs.imeOptions)
        return connection
    }

    private fun composing(): Boolean = BaseInputConnection.getComposingSpanStart(text) >= 0 &&
        BaseInputConnection.getComposingSpanEnd(text) > BaseInputConnection.getComposingSpanStart(text)

    private fun canSubmit() = isEnabled && hasFocus() && isShown && !composing()

    private fun isEnter(key: Int) = key == KeyEvent.KEYCODE_ENTER || key == KeyEvent.KEYCODE_NUMPAD_ENTER

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (isEnter(keyCode) && sendMode == ComposerSendMode.ENTER && event.hasNoModifiers()) {
            if (event.repeatCount == 0) {
                enterKey = keyCode
                enterScope = sendScope()
                sendOnKeyUp = canSubmit()
            }
            // A held key sends once on release; candidate confirmation never submits.
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (isEnter(keyCode) && enterKey == keyCode) {
            enterKey = null
            val submit = sendOnKeyUp && !event.isCanceled && event.hasNoModifiers() &&
                sendMode == ComposerSendMode.ENTER && enterScope == sendScope() && canSubmit()
            sendOnKeyUp = false
            if (submit) onSendRequest()
            return true
        }
        if (isEnter(keyCode) && sendMode == ComposerSendMode.ENTER && event.hasNoModifiers()) return true
        return super.onKeyUp(keyCode, event)
    }

    override fun onFocusChanged(focused: Boolean, direction: Int, previous: Rect?) {
        if (!focused) sendOnKeyUp = false
        super.onFocusChanged(focused, direction, previous)
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        if (!hasWindowFocus) sendOnKeyUp = false
        super.onWindowFocusChanged(hasWindowFocus)
    }
}
