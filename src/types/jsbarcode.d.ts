declare module 'jsbarcode' {
  export interface JsBarcodeOptions {
    format?: string;
    width?: number;
    height?: number;
    displayValue?: boolean;
    fontOptions?: string;
    font?: string;
    textAlign?: string;
    textPosition?: string;
    textMargin?: number;
    fontSize?: number;
    background?: string;
    lineColor?: string;
    margin?: number;
    marginTop?: number;
    marginBottom?: number;
    marginLeft?: number;
    marginRight?: number;
  }

  function JsBarcode(
    element: HTMLElement | SVGElement | HTMLCanvasElement | string,
    text: string,
    options?: JsBarcodeOptions
  ): void;

  export default JsBarcode;
}
