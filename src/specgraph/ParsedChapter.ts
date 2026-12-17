export type ParsedChapter = {
    addr: string;
    parentAddr: string | null;
    kind: "page" | "heading" | "resource" | "profile" | "element" | "valueset" | "codesystem" | "operation" | "searchparam";
    title: string;
    sectionNum: string | null;
    sectionSort: number[] | null;
    path: string[];
    level: number;
    ord: number;
    text: string;
    file: string;
    url: string | null;
    hash: string;
};
