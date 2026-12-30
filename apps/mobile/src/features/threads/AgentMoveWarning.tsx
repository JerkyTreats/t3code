import { T } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function AgentMoveWarning() {
  return (
    <Text className="text-sm leading-normal text-foreground-secondary">
      <T>
        Agent profiles stay in their original project. Provider history may retain earlier agent
        memory.
      </T>
    </Text>
  );
}
