using System;
using System.Collections.Generic;
using System.Globalization;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Text;
using System.Web.Script.Serialization;

internal static class SpeechWorker
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 12000 };
    private static readonly object OutputLock = new object();

    private static void Write(object value)
    {
        lock (OutputLock)
        {
            Console.Out.WriteLine(Json.Serialize(value));
            Console.Out.Flush();
        }
    }

    private static Dictionary<string, object> Result(bool ok, string message)
    {
        return new Dictionary<string, object> { { "ok", ok }, { "message", message } };
    }

    private static List<RecognizerInfo> InstalledRecognizers()
    {
        return new List<RecognizerInfo>(SpeechRecognitionEngine.InstalledRecognizers());
    }

    internal static int SelectRecognizerIndex(IList<CultureInfo> installed, CultureInfo preferred)
    {
        for (int i = 0; i < installed.Count; i++)
            if (installed[i].Equals(preferred)) return i;
        for (int i = 0; i < installed.Count; i++)
            if (installed[i].TwoLetterISOLanguageName == preferred.TwoLetterISOLanguageName) return i;
        // Built-in commands are English; do not silently choose an unrelated language.
        for (int i = 0; i < installed.Count; i++)
            if (installed[i].Name == "en-US") return i;
        for (int i = 0; i < installed.Count; i++)
            if (installed[i].TwoLetterISOLanguageName == "en") return i;
        return -1;
    }

    private static RecognizerInfo SelectRecognizer(List<RecognizerInfo> installed)
    {
        int index = SelectRecognizerIndex(
            installed.ConvertAll(delegate(RecognizerInfo info) { return info.Culture; }),
            CultureInfo.CurrentCulture);
        return index < 0 ? null : installed[index];
    }

    private static Dictionary<string, object> CheckRecognizer()
    {
        List<RecognizerInfo> recognizers = InstalledRecognizers();
        List<string> languages = recognizers.ConvertAll(delegate(RecognizerInfo info) { return info.Culture.Name; });
        RecognizerInfo selected = SelectRecognizer(recognizers);
        string message = selected != null ? "" : String.Format(
            "No compatible offline recognizer is installed for {0}. Installed speech languages: {1}. Add an English speech recognizer or one matching your language in Windows Settings.",
            CultureInfo.CurrentCulture.Name, languages.Count == 0 ? "none" : String.Join(", ", languages.ToArray()));
        return new Dictionary<string, object> {
            { "ok", selected != null }, { "message", message }, { "languages", languages },
            { "selectedLanguage", selected == null ? "" : selected.Culture.Name }
        };
    }

    private const float InterruptConfidence = 0.80f;
    private const string InterruptGrammarName = "JarvisStopOnly";
    private static readonly string[] InterruptPhrases = { "Jarvis stop", "hey Jarvis stop", "Jarvis stop talking" };

    private static RecognizerInfo SelectInterruptRecognizer(List<RecognizerInfo> installed)
    {
        List<RecognizerInfo> english = installed.FindAll(delegate(RecognizerInfo info)
        {
            return info.Culture.TwoLetterISOLanguageName == "en";
        });
        return SelectRecognizer(english);
    }

    private static Grammar MakeInterruptGrammar(CultureInfo culture)
    {
        GrammarBuilder builder = new GrammarBuilder();
        builder.Culture = culture;
        builder.Append(new Choices(InterruptPhrases));
        Grammar grammar = new Grammar(builder);
        grammar.Name = InterruptGrammarName;
        return grammar;
    }

    private static bool IsInterrupt(RecognitionResult result)
    {
        return result != null && result.Confidence >= InterruptConfidence
            && result.Grammar != null && result.Grammar.Name == InterruptGrammarName
            && Array.Exists(InterruptPhrases, delegate(string phrase)
               { return String.Equals(phrase, result.Text, StringComparison.OrdinalIgnoreCase); });
    }

    private static void Listen(bool interruptOnly)
    {
        List<RecognizerInfo> installed = InstalledRecognizers();
        RecognizerInfo selected = interruptOnly ? SelectInterruptRecognizer(installed) : SelectRecognizer(installed);
        if (selected == null)
        {
            object message = interruptOnly ? "Voice interruption needs an installed English offline speech recognizer." : CheckRecognizer()["message"];
            Write(new Dictionary<string, object> { { "type", "error" }, { "message", message } });
            return;
        }

        string culture = selected.Culture.Name;
        SpeechRecognitionEngine recognizer = null;
        try
        {
            recognizer = new SpeechRecognitionEngine(selected);
            recognizer.SetInputToDefaultAudioDevice();
            if (interruptOnly) recognizer.LoadGrammar(MakeInterruptGrammar(selected.Culture));
            else recognizer.LoadGrammar(new DictationGrammar());
        }
        catch (Exception)
        {
            if (recognizer != null) recognizer.Dispose();
            Write(new Dictionary<string, object> { { "type", "error" }, { "message", "Microphone unavailable. Connect or enable a microphone, allow desktop microphone access in Windows Settings, and try again." } });
            return;
        }

        try
        {
            Write(new Dictionary<string, object> { { "type", "ready" }, { "message", "Listening with the offline " + culture + " recognizer." } });
            while (true)
            {
                RecognitionResult result = recognizer.Recognize(TimeSpan.FromSeconds(1));
                if (interruptOnly)
                {
                    if (!IsInterrupt(result)) continue;
                    Write(new Dictionary<string, object> { { "type", "text" }, { "text", "Jarvis stop" } });
                    Write(new Dictionary<string, object> { { "type", "stopped" } });
                    return;
                }
                if (result != null && !String.IsNullOrWhiteSpace(result.Text))
                {
                    string text = result.Text.Length > 5000 ? result.Text.Substring(0, 5000) : result.Text;
                    Write(new Dictionary<string, object> { { "type", "text" }, { "text", text } });
                }
            }
        }
        catch (Exception)
        {
            Write(new Dictionary<string, object> { { "type", "error" }, { "message", "Windows offline speech recognition failed. Check microphone access and installed Windows speech languages." } });
        }
        finally
        {
            if (recognizer != null) recognizer.Dispose();
        }
    }

    private static List<Dictionary<string, object>> Voices()
    {
        List<Dictionary<string, object>> voices = new List<Dictionary<string, object>>();
        using (SpeechSynthesizer synthesizer = new SpeechSynthesizer())
        {
            foreach (InstalledVoice voice in synthesizer.GetInstalledVoices())
            {
                voices.Add(new Dictionary<string, object> {
                    { "name", voice.VoiceInfo.Name },
                    { "language", voice.VoiceInfo.Culture.Name }
                });
            }
        }
        return voices;
    }

    private static Dictionary<string, object> ReadRequest()
    {
        string line = Console.In.ReadLine();
        if (String.IsNullOrWhiteSpace(line) || line.Length > 5000) throw new ArgumentException();
        Dictionary<string, object> request = Json.Deserialize<Dictionary<string, object>>(line);
        if (request == null) throw new ArgumentException();
        return request;
    }

    private static int Speak()
    {
        try
        {
            Dictionary<string, object> request = ReadRequest();
            string text = request.ContainsKey("text") ? request["text"] as string : null;
            if (String.IsNullOrWhiteSpace(text) || text.Length > 2000)
            {
                Write(Result(false, "Speech text must contain 1-2,000 characters."));
                return 0;
            }

            string voice = request.ContainsKey("voice") ? request["voice"] as string : "";
            int rate = Convert.ToInt32(request["rate"], CultureInfo.InvariantCulture);
            int volume = Convert.ToInt32(request["volume"], CultureInfo.InvariantCulture);
            if (rate < -10 || rate > 10 || volume < 0 || volume > 100 || (voice != null && voice.Length > 256))
            {
                Write(Result(false, "Speech settings are outside their allowed range."));
                return 0;
            }

            using (SpeechSynthesizer synthesizer = new SpeechSynthesizer())
            {
                if (!String.IsNullOrEmpty(voice))
                {
                    bool installed = false;
                    foreach (InstalledVoice candidate in synthesizer.GetInstalledVoices())
                    {
                        if (String.Equals(candidate.VoiceInfo.Name, voice, StringComparison.Ordinal)) installed = true;
                    }
                    if (!installed)
                    {
                        Write(Result(false, "The selected voice is not installed on this computer."));
                        return 0;
                    }
                    synthesizer.SelectVoice(voice);
                }
                synthesizer.Rate = rate;
                synthesizer.Volume = volume;
                synthesizer.SetOutputToDefaultAudioDevice();
                synthesizer.SpeakStarted += delegate { Console.Error.WriteLine("JARVIS_AUDIO_STARTED"); };
                synthesizer.Speak(text);
            }
            Write(new Dictionary<string, object> { { "ok", true } });
        }
        catch (Exception)
        {
            Write(Result(false, "Windows speech synthesis failed. Check that a Windows voice and audio output device are installed."));
        }
        return 0;
    }

    private static int Main(string[] args)
    {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length == 2 && args[0] == "--listen" && args[1] == "--check")
        {
            try { Write(CheckRecognizer()); }
            catch (Exception) { Write(Result(false, "Windows offline speech recognition is unavailable. Check installed speech languages.")); }
            return 0;
        }
        if (args.Length == 1 && args[0] == "--listen")
        {
            Listen(false);
            return 0;
        }
        if (args.Length == 2 && args[0] == "--listen" && args[1] == "--interrupt")
        {
            Listen(true);
            return 0;
        }
        if (args.Length == 1 && args[0] == "--voices")
        {
            try { Write(new Dictionary<string, object> { { "ok", true }, { "voices", Voices() } }); }
            catch (Exception) { Write(Result(false, "Windows speech voices are unavailable.")); }
            return 0;
        }
        if (args.Length == 1 && args[0] == "--speak") return Speak();

        Write(Result(false, "Unsupported speech operation."));
        return 2;
    }
}
