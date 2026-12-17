import { describe, expect, test } from "bun:test";
import parseHtmlChapters from "./parseHtmlChapters";

describe("specgraph.parseHtmlChapters", () => {
    test("extracts anchored heading hierarchy and converts body to markdown", () => {
        const html = `<html><head><title>Http - FHIR v4.0.1</title></head><body>
        <div id="segment-content">
          <h1>RESTful API</h1>
          <p>Intro paragraph about FHIR REST.</p>
          <a name="update"></a>
          <h2 class="self-link-parent"><span class="sectioncount">3.1.0.4<a name="3.1.0.4"> </a></span> Update <a href="http.html#update" class="self-link"><svg></svg></a></h2>
          <p>The <code>update</code> interaction creates a new current version.</p>
          <a name="cond-update"></a>
          <h3 class="self-link-parent"><span class="sectioncount">3.1.0.4.3</span> Conditional update <a href="http.html#cond-update" class="self-link"></a></h3>
          <ul><li>Match zero: create</li><li>Match one: update</li></ul>
        </div>
        <div id="segment-footer">Footer noise</div>
        </body></html>`;

        const res = parseHtmlChapters({} as any, null, {
            html,
            realm: "fhir",
            sourceId: "r4",
            file: "http.html",
            siteUrl: "https://hl7.org/fhir/R4/",
            sourceTitle: "FHIR R4",
        });

        expect(res.length).toBe(3);
        expect(res[0]!.addr).toBe("fhir/r4/http");
        expect(res[0]!.parentAddr).toBeNull();
        expect(res[0]!.text).toContain("Intro paragraph about FHIR REST.");
        expect(res[0]!.text).not.toContain("Footer noise");

        expect(res[1]!.addr).toBe("fhir/r4/http#update");
        expect(res[1]!.parentAddr).toBe("fhir/r4/http");
        expect(res[1]!.sectionNum).toBe("3.1.0.4");
        expect(res[1]!.url).toBe("https://hl7.org/fhir/R4/http.html#update");
        expect(res[1]!.text).toContain("`update`");

        expect(res[2]!.addr).toBe("fhir/r4/http#cond-update");
        expect(res[2]!.parentAddr).toBe("fhir/r4/http#update");
        expect(res[2]!.path).toEqual(["FHIR R4", "RESTful API", "Update", "Conditional update"]);
        expect(res[2]!.text).toContain("- Match zero: create");
    });
});
