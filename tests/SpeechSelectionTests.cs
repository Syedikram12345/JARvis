using System;
using System.Globalization;

internal static class SpeechSelectionTests
{
    private static void Check(string preferred, string expected, params string[] installed)
    {
        CultureInfo[] cultures = Array.ConvertAll(installed, delegate(string name) { return new CultureInfo(name); });
        int index = SpeechWorker.SelectRecognizerIndex(cultures, new CultureInfo(preferred));
        string actual = index < 0 ? null : cultures[index].Name;
        if (actual != expected) throw new Exception(preferred + ": expected " + expected + ", got " + actual);
    }

    private static void Main()
    {
        Check("en-IN", "en-US", "en-US");
        Check("en-IN", "en-IN", "en-US", "en-IN");
        Check("en-IN", "en-GB", "fr-FR", "en-GB");
        Check("fr-CA", "fr-FR", "en-US", "fr-FR");
        Check("hi-IN", "en-US", "fr-FR", "en-US");
        Check("hi-IN", "en-GB", "en-GB");
        Check("en-IN", null, "fr-FR");
        Check("en-IN", null);
        Console.WriteLine("Speech selection regression tests passed, including en-IN with only en-US installed.");
    }
}
