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

    private static object CheckRecognizer()
    {
        List<RecognizerInfo> recognizers = InstalledRecognizers();
        List<string> languages = recognizers.ConvertAll(delegate(RecognizerInfo info) { return info.Culture.Name; });
        if (recognizers.Count == 0)
        {
            return Result(false, "No Windows offline speech recognizer is installed. Add a speech language in Windows Settings, then try again.");
        }

        string culture = CultureInfo.CurrentCulture.Name;
        bool available = languages.Contains(culture);
        string message = available ? "" : String.Format(
            "Windows has no offline recognizer for {0}. Installed speech languages: {1}. Add a matching speech language in Windows Settings.",
            culture, String.Join(", ", languages.ToArray()));
        return new Dictionary<string, object> { { "ok", available }, { "message", message }, { "languages", languages } };
    }

    private static void Listen()
    {
        Dictionary<string, object> check = (Dictionary<string, object>)CheckRecognizer();
        if (!(bool)check["ok"])
        {
            Write(new Dictionary<string, object> { { "type", "error" }, { "message", check["message"] } });
            return;
        }

        string culture = CultureInfo.CurrentCulture.Name;
        SpeechRecognitionEngine recognizer = null;
        try
        {
            recognizer = new SpeechRecognitionEngine(new CultureInfo(culture));
            recognizer.SetInputToDefaultAudioDevice();
            recognizer.LoadGrammar(new DictationGrammar());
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
            Listen();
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
