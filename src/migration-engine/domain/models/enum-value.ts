export interface EnumValueProperties {
  name: string;
}

export class EnumValue {
  readonly name: string;

  constructor(props: EnumValueProperties) {
    this.name = props.name;
  }
}
