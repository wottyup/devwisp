package com.sevencnup.devwisp

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AnimateUiIconResourcesTest {
    private val command = Regex("([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)")
    private val number = Regex("[-+]?(?:[0-9]*\\.[0-9]+|[0-9]+\\.?[0-9]*)(?:[eE][-+]?[0-9]+)?")

    /** Android requires the two SVG arc flags to be separate numeric arguments. */
    private fun androidCompatibleArcs(path: String): Boolean = command.findAll(path).all { match ->
        if (!match.groupValues[1].equals("a", ignoreCase = true)) return@all true
        val values = number.findAll(match.groupValues[2]).map { it.value }.toList()
        values.isNotEmpty() && values.size % 7 == 0 && values.chunked(7).all { arc ->
            arc[3] in setOf("0", "1") && arc[4] in setOf("0", "1")
        }
    }

    @Test fun `ported vectors use arc syntax accepted by Android`() {
        val directory = sequenceOf(File("src/main/res/drawable"), File("app/src/main/res/drawable"),
            File("android/app/src/main/res/drawable")).firstOrNull(File::isDirectory)
            ?: error("Android drawable directory not found")
        val pathData = Regex("android:pathData=\"([^\"]+)\"")
        val icons = directory.listFiles().orEmpty().filter { it.extension == "xml" && "Animate UI Lucide" in it.readText() }
        assertTrue("Expected ported Animate UI icons", icons.isNotEmpty())
        for (icon in icons) for (path in pathData.findAll(icon.readText())) {
            assertTrue("Unsupported arc in ${icon.name}: ${path.groupValues[1]}", androidCompatibleArcs(path.groupValues[1]))
        }
    }

    @Test fun `compact svg arc flags are rejected`() {
        assertFalse(androidCompatibleArcs("M0 0a2 2 0 00-2-2"))
        assertTrue(androidCompatibleArcs("M0 0a2 2 0 0 0 -2 -2"))
    }
}
